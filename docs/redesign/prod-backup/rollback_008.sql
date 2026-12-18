-- Rollback for supabase/migrations/008_exam_integrity_remediation.sql.
-- GENERATED from a database built with migrations 001-007 (function bodies via
-- pg_get_functiondef, EXECUTE privileges via aclexplode) and VERIFIED: applying 001-008
-- and then this file gives the same schema fingerprint (schema_fingerprint.sql) and the
-- same function privileges as 001-007, except for telegram_link_quarantine (kept, see
-- below). Generator: gen_rollback_008.mjs. Check: tests/db/rollback008.test.js.
--
-- ORDER: roll the application (server.js) back first. The remediated server calls
-- claim_free_essay_grading and answer_key_locked_tests; against a rolled-back database it
-- fails closed (free essay grading answers 503, custom-test results withhold all keys).
--
-- DATA: free_essay_gradings is dropped (the 007-era server counts free gradings with
-- test_sessions.essay_graded_at instead, so users regain at most one free grading per
-- essay they already used). telegram_link_quarantine is KEPT: it holds the Telegram links
-- that 008 detached from accounts that did not own them. Restoring them would re-open
-- audit SEC-04; the statement to do so on purpose is at the end, commented out.
-- Rows written by the new triggers (audit log rows, abandoned sessions) are left as they are.
BEGIN;

DROP TRIGGER IF EXISTS trg_profiles_close_sessions_on_suspension ON public.profiles;
DROP TRIGGER IF EXISTS trg_guard_notification_update ON public.notifications;
DROP TRIGGER IF EXISTS trg_audit_admin_profiles ON public.profiles;
DROP TRIGGER IF EXISTS trg_audit_admin_questions ON public.questions;
DROP TRIGGER IF EXISTS trg_audit_admin_transactions ON public.transactions;
DROP TRIGGER IF EXISTS trg_audit_admin_ip_blacklist ON public.ip_blacklist;

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_telegram_id_reserved_email;

DROP FUNCTION IF EXISTS public.claim_free_essay_grading(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.complete_free_essay_grading(uuid, uuid);
DROP FUNCTION IF EXISTS public.release_free_essay_grading(uuid, uuid);
DROP TABLE IF EXISTS public.free_essay_gradings;
DROP FUNCTION IF EXISTS public.close_sessions_on_suspension();
DROP FUNCTION IF EXISTS public.guard_notification_update();
DROP FUNCTION IF EXISTS public.log_admin_change();

-- Functions 008 replaced, as they were after 007.
CREATE OR REPLACE FUNCTION public.check_practice_answer(p_session_id uuid, p_question_id uuid, p_user_answer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_max_attempts CONSTANT integer := 3;
    v_sq RECORD;
    v_q RECORD;
    v_is_correct boolean := false;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.test_sessions ts
        WHERE ts.id = p_session_id AND ts.user_id = auth.uid()
          AND ts.session_type = 'practice' AND ts.status = 'in_progress'
    ) THEN
        RAISE EXCEPTION 'Invalid or expired or unauthorized session';
    END IF;

    SELECT * INTO v_sq FROM public.session_questions
    WHERE session_id = p_session_id AND question_id = p_question_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found in this session';
    END IF;

    IF v_sq.is_answered THEN
        RAISE EXCEPTION 'Question already answered';
    END IF;

    IF v_sq.attempt_count >= v_max_attempts THEN
        RAISE EXCEPTION 'Maximum attempts reached for this question';
    END IF;

    SELECT * INTO v_q FROM public.questions WHERE id = p_question_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found';
    END IF;

    IF v_q.question_type = 'written' THEN
        v_is_correct := lower(trim(p_user_answer)) = ANY (
            SELECT lower(trim(x)) FROM unnest(string_to_array(coalesce(v_q.correct_answer_text, ''), ',')) AS x
        );
    ELSE
        v_is_correct := (p_user_answer ~ '^\d+$') AND (p_user_answer::integer = v_q.correct_option_index);
    END IF;

    UPDATE public.session_questions
    SET attempt_count = attempt_count + 1,
        is_answered = v_is_correct OR (attempt_count + 1 >= v_max_attempts),
        answered_at = CASE WHEN v_is_correct OR (attempt_count + 1 >= v_max_attempts) THEN now() ELSE answered_at END
    WHERE session_id = p_session_id AND question_id = p_question_id;

    INSERT INTO public.attempts (user_id, test_id, question_id, user_answer, is_correct, points_earned)
    VALUES (auth.uid(), v_q.test_id, p_question_id, p_user_answer, v_is_correct, CASE WHEN v_is_correct THEN v_q.points ELSE 0 END);

    RETURN jsonb_build_object(
        'isCorrect', v_is_correct,
        'correctOptionIndex', v_q.correct_option_index,
        'correctAnswer', v_q.correct_answer_text,
        'explanation_uz', v_q.explanation_uz,
        'explanation_ru', v_q.explanation_ru,
        'attemptsLeft', GREATEST(v_max_attempts - (v_sq.attempt_count + 1), 0)
    );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.create_practice_session(p_question_ids uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_session_id uuid;
BEGIN
    IF p_question_ids IS NULL OR array_length(p_question_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'No questions provided';
    END IF;

    INSERT INTO public.test_sessions (user_id, status, session_type, started_at)
    VALUES (auth.uid(), 'in_progress', 'practice', now())
    RETURNING id INTO v_session_id;

    -- Accessible now (free/visible test, or an active subscription), or previously served
    -- to this user (retrying their own mistakes / bookmarks).
    INSERT INTO public.session_questions (session_id, question_id)
    SELECT v_session_id, q.id
    FROM public.questions q
    WHERE q.id = ANY (p_question_ids) AND q.status IN ('approved', 'published')
      AND (public.can_access_test(q.test_id) OR public.was_served_question(q.id))
    ON CONFLICT (session_id, question_id) DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM public.session_questions WHERE session_id = v_session_id) THEN
        DELETE FROM public.test_sessions WHERE id = v_session_id;
        RAISE EXCEPTION 'No accessible questions in this selection';
    END IF;

    RETURN v_session_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.generate_random_practice_session(p_subject text, p_difficulties text[], p_limit integer)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_session_id uuid;
BEGIN
    IF p_limit IS NULL OR p_limit <= 0 OR p_limit > 200 THEN
        RAISE EXCEPTION 'Invalid question count requested';
    END IF;

    INSERT INTO public.test_sessions (user_id, status, session_type, started_at)
    VALUES (auth.uid(), 'in_progress', 'practice', now())
    RETURNING id INTO v_session_id;

    INSERT INTO public.session_questions (session_id, question_id)
    SELECT v_session_id, q.id
    FROM public.questions q
    JOIN public.mock_tests mt ON mt.id = q.test_id
    WHERE q.status IN ('approved', 'published')
      AND public.can_access_test(mt.id)
      AND (p_subject IS NULL OR mt.subject ILIKE '%' || p_subject || '%')
      AND (p_difficulties IS NULL OR array_length(p_difficulties, 1) IS NULL OR q.difficulty = ANY (p_difficulties))
    ORDER BY random()
    LIMIT p_limit;

    IF NOT EXISTS (SELECT 1 FROM public.session_questions WHERE session_id = v_session_id) THEN
        DELETE FROM public.test_sessions WHERE id = v_session_id;
        RAISE EXCEPTION 'No matching questions found';
    END IF;

    RETURN v_session_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.get_question_metadata(p_test_ids uuid[])
 RETURNS TABLE(id uuid, test_id uuid, topic text, subtopic text, difficulty text, question_type text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    SELECT q.id, q.test_id, q.topic, q.subtopic, q.difficulty, q.question_type
    FROM public.questions q
    WHERE q.test_id = ANY (p_test_ids) AND q.status IN ('approved', 'published')
      AND public.can_access_test(q.test_id);
$function$
;

CREATE OR REPLACE FUNCTION public.get_practice_questions(p_session_id uuid)
 RETURNS TABLE(id uuid, test_id uuid, order_num integer, text text, image_url text, options jsonb, points numeric, topic text, subtopic text, difficulty text, status text, question_type text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.test_sessions ts
        WHERE ts.id = p_session_id AND ts.user_id = auth.uid() AND ts.session_type = 'practice'
    ) THEN
        RAISE EXCEPTION 'Invalid or unauthorized session';
    END IF;

    RETURN QUERY
    SELECT q.id, q.test_id, q.order_num, q.text, q.image_url, q.options,
           q.points, q.topic, q.subtopic, q.difficulty, q.status, q.question_type
    FROM public.questions q
    JOIN public.session_questions sq ON sq.question_id = q.id
    WHERE sq.session_id = p_session_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
$function$
;

-- Seal predicates are dropped after the functions that called them were restored.
DROP FUNCTION IF EXISTS public.answer_key_locked(uuid);
DROP FUNCTION IF EXISTS public.answer_key_locked_tests(uuid, uuid[]);
DROP FUNCTION IF EXISTS public.answer_key_locked_for(uuid, uuid);
DROP FUNCTION IF EXISTS public.test_schedule_sealed_for(uuid, uuid);

-- EXECUTE privileges of the SECURITY DEFINER functions exactly as after 007 (008 section 8
-- had revoked anon/PUBLIC). Extension functions are not touched.
REVOKE ALL ON FUNCTION admin_renew_subscription(uuid,integer,uuid,boolean) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION admin_renew_subscription(uuid,integer,uuid,boolean) TO authenticated;
REVOKE ALL ON FUNCTION can_access_test(uuid) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION can_access_test(uuid) TO authenticated;
REVOKE ALL ON FUNCTION check_practice_answer(uuid,uuid,text) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION check_practice_answer(uuid,uuid,text) TO authenticated;
REVOKE ALL ON FUNCTION create_exam_session(uuid) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION create_exam_session(uuid) TO authenticated;
REVOKE ALL ON FUNCTION create_practice_session(uuid[]) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION create_practice_session(uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION finalize_exam_submission(uuid,uuid,numeric,jsonb,integer) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION finalize_exam_submission(uuid,uuid,numeric,jsonb,integer) TO service_role;
REVOKE ALL ON FUNCTION generate_random_practice_session(text,text[],integer) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION generate_random_practice_session(text,text[],integer) TO authenticated;
REVOKE ALL ON FUNCTION get_practice_questions(uuid) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION get_practice_questions(uuid) TO authenticated;
REVOKE ALL ON FUNCTION get_question_metadata(uuid[]) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION get_question_metadata(uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION handle_new_user() FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION handle_new_user() TO PUBLIC;
REVOKE ALL ON FUNCTION has_active_subscription() FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION has_active_subscription() TO authenticated;
REVOKE ALL ON FUNCTION is_admin() FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION is_admin() TO anon; GRANT EXECUTE ON FUNCTION is_admin() TO authenticated;
REVOKE ALL ON FUNCTION log_admin_action() FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION log_admin_action() TO PUBLIC;
REVOKE ALL ON FUNCTION touch_presence() FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION touch_presence() TO authenticated;
REVOKE ALL ON FUNCTION update_my_profile(text,text,text,text,date) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION update_my_profile(text,text,text,text,date) TO authenticated;
REVOKE ALL ON FUNCTION was_served_question(uuid) FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE ON FUNCTION was_served_question(uuid) TO authenticated;

COMMIT;

-- Deliberately NOT run (re-opens SEC-04): re-attach the quarantined Telegram links.
-- UPDATE public.profiles p SET telegram_id = q.telegram_id, telegram_username = q.telegram_username
--   FROM public.telegram_link_quarantine q WHERE q.profile_id = p.id AND p.telegram_id IS NULL;
