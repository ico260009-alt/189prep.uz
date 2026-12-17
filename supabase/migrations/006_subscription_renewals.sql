-- 006: subscription renewals with one consistent rule, recorded once.
--
-- Approved policy (docs/redesign/decisions.md, "Renewal policy"):
--   1. Active subscription (paid tier and subscription_until > now()): the new term is
--      added to the current expiry, so no paid day is lost.
--   2. Expired subscription: the new term starts when the admin processes the renewal.
--   3. No subscription yet: the new term starts at activation, i.e. also when the admin
--      processes it.
--   4. Terms are calendar months, not 30/90 days. Month arithmetic runs in Tashkent
--      local time (Asia/Tashkent, UTC+5, no DST), so "one month from 31 January" is the last
--      day of February, and a renewal processed late in the evening is not shifted by the
--      UTC day boundary.
--   5. Duplicates: each renewal carries a client-generated request id. Re-sending the same
--      id (double click, network retry) returns the first result and extends nothing. A
--      second, different renewal for the same user within 10 minutes is refused unless
--      the admin confirms it explicitly. The profile row is locked while the new expiry
--      is computed, so two admins renewing at once are applied one after the other.
--
-- Additive and idempotent: one new table and three functions. No existing row is changed
-- by running this file. Not applied to production by this repository.

BEGIN;

-- Ledger of processed renewals (also the audit trail for subscription changes).
CREATE TABLE IF NOT EXISTS public.subscription_renewals (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    request_id      uuid NOT NULL UNIQUE,
    user_id         uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    months          integer NOT NULL CHECK (months IN (1, 3)),
    basis           text NOT NULL CHECK (basis IN ('extend_active', 'start_now')),
    previous_tier   text,
    previous_until  timestamptz,
    starts_at       timestamptz NOT NULL,
    new_until       timestamptz NOT NULL,
    processed_by    uuid REFERENCES auth.users (id) ON DELETE SET NULL,
    processed_at    timestamptz NOT NULL DEFAULT now(),
    CHECK (new_until > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_subscription_renewals_user
    ON public.subscription_renewals (user_id, processed_at DESC);

ALTER TABLE public.subscription_renewals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_renewals FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read renewals" ON public.subscription_renewals;
CREATE POLICY "Admins read renewals" ON public.subscription_renewals
    FOR SELECT USING (public.is_admin());

-- Nobody writes the ledger directly; admin_renew_subscription() is the only writer.
REVOKE ALL ON public.subscription_renewals FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.subscription_renewals TO authenticated;   -- admins only, by policy

-- Calendar-month addition in Tashkent local time. Postgres clamps to the last day of the
-- target month (31 Jan + 1 month = 28/29 Feb), and keeps the time of day.
CREATE OR REPLACE FUNCTION public.add_subscription_months(p_from timestamptz, p_months integer)
RETURNS timestamptz
LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT ((p_from AT TIME ZONE 'Asia/Tashkent') + make_interval(months => p_months))
           AT TIME ZONE 'Asia/Tashkent';
$$;

-- Where a renewal starts: the current expiry while a paid subscription is active,
-- otherwise p_now. "Active" matches has_active_subscription() and shared/entitlements.js
-- (expiry strictly after now); suspension does not shorten a paid term, so it is ignored.
CREATE OR REPLACE FUNCTION public.subscription_renewal_start(
    p_tier text, p_until timestamptz, p_now timestamptz
) RETURNS timestamptz
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE
        WHEN p_tier IN ('plus', 'pro') AND p_until IS NOT NULL AND p_until > p_now THEN p_until
        ELSE p_now
    END;
$$;

CREATE OR REPLACE FUNCTION public.admin_renew_subscription(
    p_user_id       uuid,
    p_months        integer,
    p_request_id    uuid,
    p_allow_recent  boolean DEFAULT false
) RETURNS public.subscription_renewals
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_now      timestamptz := now();
    v_profile  public.profiles%ROWTYPE;
    v_existing public.subscription_renewals%ROWTYPE;
    v_start    timestamptz;
    v_row      public.subscription_renewals%ROWTYPE;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can renew subscriptions' USING ERRCODE = '42501';
    END IF;
    IF p_months IS NULL OR p_months NOT IN (1, 3) THEN
        RAISE EXCEPTION 'Unsupported plan length: % (allowed: 1 or 3 months)', p_months
            USING ERRCODE = '22023';
    END IF;
    IF p_request_id IS NULL THEN
        RAISE EXCEPTION 'request id is required' USING ERRCODE = '22023';
    END IF;

    -- Serialise renewals of the same user (two admins, or two tabs).
    SELECT * INTO v_profile FROM public.profiles WHERE id = p_user_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
    END IF;

    -- Same request again (double click, retry): return the first result, change nothing.
    SELECT * INTO v_existing FROM public.subscription_renewals WHERE request_id = p_request_id;
    IF FOUND THEN
        IF v_existing.user_id <> p_user_id OR v_existing.months <> p_months THEN
            RAISE EXCEPTION 'request id already used for a different renewal'
                USING ERRCODE = '22023';
        END IF;
        RETURN v_existing;
    END IF;

    -- A different renewal for the same user a moment ago is probably a mistake.
    IF NOT p_allow_recent AND EXISTS (
        SELECT 1 FROM public.subscription_renewals
        WHERE user_id = p_user_id AND processed_at > v_now - interval '10 minutes'
    ) THEN
        RAISE EXCEPTION 'recent_renewal: this user was renewed less than 10 minutes ago'
            USING ERRCODE = 'P0001', HINT = 'Confirm to renew again.';
    END IF;

    v_start := public.subscription_renewal_start(
        v_profile.subscription_tier, v_profile.subscription_until, v_now);

    INSERT INTO public.subscription_renewals (
        request_id, user_id, months, basis, previous_tier, previous_until,
        starts_at, new_until, processed_by, processed_at)
    VALUES (
        p_request_id, p_user_id, p_months,
        CASE WHEN v_start > v_now THEN 'extend_active' ELSE 'start_now' END,
        v_profile.subscription_tier, v_profile.subscription_until,
        v_start, public.add_subscription_months(v_start, p_months), auth.uid(), v_now)
    RETURNING * INTO v_row;

    -- Both durations are the same 'pro' access; a legacy 'plus' user becomes 'pro'.
    UPDATE public.profiles
       SET subscription_tier = 'pro',
           subscription_until = v_row.new_until,
           updated_at = v_now
     WHERE id = p_user_id;

    RETURN v_row;
END;
$$;

ALTER FUNCTION public.admin_renew_subscription(uuid, integer, uuid, boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.admin_renew_subscription(uuid, integer, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_renew_subscription(uuid, integer, uuid, boolean) TO authenticated;

COMMIT;
