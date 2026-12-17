-- 005: who is online, without publishing user IDs.
--
-- Before: every signed-in browser joined the PUBLIC realtime presence channel
-- `global_online` with its user id as the presence key and in the payload. Anyone with the
-- publishable key could join that channel and list the user ids of everyone online.
--
-- After:
--   * The public channel carries only an anonymous per-tab key and `online_at`, so it can
--     still count visitors (guests included) but identifies nobody.
--   * Signed-in browsers call touch_presence() about once a minute. It records
--     (auth.uid(), now()) in public.user_presence, which only admins can read (RLS).
--   * The admin "online users" list reads user_presence rows seen in the last 2 minutes.
--
-- Additive and idempotent: one new table, one new function, no change to existing data.

BEGIN;

CREATE TABLE IF NOT EXISTS public.user_presence (
    user_id       uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    last_seen_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_presence_last_seen ON public.user_presence (last_seen_at DESC);

ALTER TABLE public.user_presence ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_presence FORCE ROW LEVEL SECURITY;

-- Only admins read it. Nobody writes it directly: touch_presence() is the only writer.
DROP POLICY IF EXISTS "Admins read presence" ON public.user_presence;
CREATE POLICY "Admins read presence" ON public.user_presence
    FOR SELECT USING (public.is_admin());

REVOKE ALL ON public.user_presence FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_presence TO authenticated;   -- filtered to admins by the policy

-- Records that the caller is online now. Writes at most once per 30 s per user, so a
-- noisy client cannot turn it into a write amplifier. Suspended accounts are not recorded.
CREATE OR REPLACE FUNCTION public.touch_presence() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_suspended) THEN
        RETURN;
    END IF;
    INSERT INTO public.user_presence AS p (user_id, last_seen_at)
    VALUES (auth.uid(), now())
    ON CONFLICT (user_id) DO UPDATE
        SET last_seen_at = now()
        WHERE p.last_seen_at < now() - interval '30 seconds';
END;
$$;

REVOKE ALL ON FUNCTION public.touch_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_presence() TO authenticated;

COMMIT;
