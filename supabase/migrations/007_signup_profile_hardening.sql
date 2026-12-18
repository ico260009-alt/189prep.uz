-- ==============================================================================
-- 007 — Harden the profile row created at signup (e-mail/password registration)
-- ==============================================================================
-- handle_new_user() copies fields from auth.users.raw_user_meta_data into
-- public.profiles. raw_user_meta_data is whatever the signing-up client sends in
-- `options.data`, and anyone holding the publishable key can call Supabase's public
-- /auth/v1/signup directly, bypassing POST /api/auth/register and its validation.
--
-- Fixes:
--   R1  telegram_id is a UNIQUE column copied from user-controlled metadata. A direct
--       signup with data {telegram_id: <victim's id>} stored that id on the attacker's
--       profile; when the real Telegram user later logged in for the first time, the
--       profile insert hit the unique constraint, the auth.users insert rolled back, and
--       that person could never create an account. Now a telegram_id (and username) is
--       only taken when the account's address is the reserved tg_<id>@t.me that the
--       server mints for that exact, signature-verified Telegram id.
--   R2  full_name was stored unbounded and unfiltered (megabytes, control characters,
--       bidi overrides that spoof names in the admin panel). It is now stripped of
--       invisible characters, whitespace-collapsed and capped at 80 characters.
--   R3  avatar_url accepted any scheme (javascript:, data:). Only https:// URLs of a
--       sane length are kept.
--
-- What signup metadata can never do (unchanged, and covered by tests/db/signup.test.js):
-- set role, subscription_tier, subscription_until or is_suspended. The trigger does not
-- read them, the profile columns default to a plain free user, and users have no UPDATE
-- policy on profiles.
--
-- Rollback: docs/redesign/prod-backup/rollback_007.sql (restores the 001 definitions of
-- handle_new_user() and update_my_profile() and drops clean_display_text()). No data is
-- changed by this migration; existing profiles are untouched.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.clean_display_text(p_value text, p_max int)
RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT nullif(
        left(
            btrim(regexp_replace(
                -- C0/C1 controls, zero-width and bidi control characters, word joiners, BOM
                regexp_replace(coalesce(p_value, ''), '[\u0001-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u2069\uFEFF]', '', 'g'),
                '\s+', ' ', 'g')),
            p_max),
        '')
$$;
REVOKE ALL ON FUNCTION public.clean_display_text(text, int) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_meta     jsonb := coalesce(NEW.raw_user_meta_data, '{}'::jsonb);
    v_tg_text  text  := v_meta->>'telegram_id';
    v_tg_id    bigint;
    v_tg_user  text;
    v_avatar   text  := v_meta->>'avatar_url';
BEGIN
    -- R1: only the reserved address for this exact Telegram id may carry it.
    IF v_tg_text ~ '^[0-9]{1,15}$' AND lower(NEW.email) = 'tg_' || v_tg_text || '@t.me' THEN
        v_tg_id := v_tg_text::bigint;
        v_tg_user := CASE WHEN (v_meta->>'telegram_username') ~ '^[A-Za-z0-9_]{1,32}$'
                          THEN v_meta->>'telegram_username' END;
    END IF;

    -- R3
    IF v_avatar IS NULL OR v_avatar !~ '^https://[^\s]+$' OR length(v_avatar) > 500 THEN
        v_avatar := NULL;
    END IF;

    INSERT INTO public.profiles (id, email, full_name, avatar_url, telegram_id, telegram_username)
    VALUES (
        NEW.id,
        NEW.email,
        public.clean_display_text(coalesce(v_meta->>'full_name', v_meta->>'name'), 80),   -- R2
        v_avatar,
        v_tg_id,
        v_tg_user
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

-- R2 also applies to later edits: the self-service profile RPC got the same filter for
-- full_name (same signature, same grants; everything else is as defined in 001).
CREATE OR REPLACE FUNCTION public.update_my_profile(
    p_full_name text DEFAULT NULL,
    p_phone text DEFAULT NULL,
    p_target_university text DEFAULT NULL,
    p_target_score text DEFAULT NULL,
    p_exam_date date DEFAULT NULL
)
RETURNS public.profiles
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_profile public.profiles;
BEGIN
    IF p_phone IS NOT NULL AND p_phone !~ '^\+?[0-9]{9,15}$' THEN
        RAISE EXCEPTION 'Invalid phone number format';
    END IF;

    UPDATE public.profiles SET
        full_name = COALESCE(public.clean_display_text(p_full_name, 80), full_name),
        phone = COALESCE(p_phone, phone),
        target_university = COALESCE(p_target_university, target_university),
        target_score = COALESCE(p_target_score, target_score),
        exam_date = COALESCE(p_exam_date, exam_date),
        updated_at = now()
    WHERE id = auth.uid()
    RETURNING * INTO v_profile;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found';
    END IF;

    RETURN v_profile;
END;
$$;
ALTER FUNCTION public.update_my_profile(text, text, text, text, date) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.update_my_profile(text, text, text, text, date) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_my_profile(text, text, text, text, date) TO authenticated;

COMMIT;
