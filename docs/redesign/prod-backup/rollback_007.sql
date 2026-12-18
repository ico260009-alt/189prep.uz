-- Rollback for supabase/migrations/007_signup_profile_hardening.sql.
-- Restores handle_new_user() and update_my_profile() exactly as defined in 001_full_schema.sql
-- and drops clean_display_text(). No table data is touched. Verified by tests/db/signup.test.js.
BEGIN;
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    INSERT INTO public.profiles (id, email, full_name, avatar_url, telegram_id, telegram_username)
    VALUES (
        NEW.id,
        NEW.email,
        NEW.raw_user_meta_data->>'full_name',
        NEW.raw_user_meta_data->>'avatar_url',
        NULLIF(NEW.raw_user_meta_data->>'telegram_id', '')::bigint,
        NEW.raw_user_meta_data->>'telegram_username'
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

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
        full_name = COALESCE(p_full_name, full_name),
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

DROP FUNCTION IF EXISTS public.clean_display_text(text, int);
COMMIT;
