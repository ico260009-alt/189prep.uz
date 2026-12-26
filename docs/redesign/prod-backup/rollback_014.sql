-- ==============================================================================
-- Rollback of supabase/migrations/014_learning_platform.sql
-- ==============================================================================
-- Returns a 014 database to the 013 functions (verified by tests/db/rollback014.test.js).
-- Roll the API/web version back FIRST, then run this.
--
-- No student data is deleted: goals, revision schedules, daily sets, study plans and AI usage
-- move to schema learning_data_014 (no API access). Applying 014 again takes them back.
-- Kept in place: every session and answer, the columns 014 added to test_sessions,
-- session_questions and bookmarks (the 013 version ignores them), and the two indexes on
-- attempts. Learning sessions that were still open are closed as abandoned; finished ones
-- appear in the 013 version as practice results.
-- learning_questions and learning_tests are derived from the question bank and are dropped;
-- 014 builds them again.
-- ==============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_attempts_to_reviews ON public.attempts;
DROP TRIGGER IF EXISTS trg_learning_index_insert ON public.questions;
DROP TRIGGER IF EXISTS trg_learning_index_update ON public.questions;
DROP TRIGGER IF EXISTS trg_learning_index_delete ON public.questions;
DROP TRIGGER IF EXISTS trg_learning_index ON public.mock_tests;

UPDATE public.test_sessions SET status = 'abandoned' WHERE learning_kind IS NOT NULL AND status = 'in_progress';

-- check_practice_answer exactly as migration 013 defines it.
CREATE OR REPLACE FUNCTION public.check_practice_answer(
    p_session_id uuid, p_question_id uuid, p_user_answer text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_max_attempts CONSTANT integer := 3;
    v_uid uuid := auth.uid();
    v_sq public.session_questions%ROWTYPE;
    v_q public.questions%ROWTYPE;
    v_answer text := btrim(coalesce(p_user_answer, ''));
    v_is_correct boolean := false;
    v_finished boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Invalid or expired or unauthorized session';
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM public.test_sessions ts
        WHERE ts.id = p_session_id AND ts.user_id = v_uid
          AND ts.session_type = 'practice' AND ts.status = 'in_progress'
    ) THEN
        RAISE EXCEPTION 'Invalid or expired or unauthorized session';
    END IF;

    IF v_answer = '' OR length(v_answer) > 2000 THEN
        RAISE EXCEPTION 'Answer is required';
    END IF;

    SELECT * INTO v_sq FROM public.session_questions
    WHERE session_id = p_session_id AND question_id = p_question_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found in this session';
    END IF;

    IF v_sq.is_answered THEN
        RAISE EXCEPTION 'Question already answered';
    END IF;

    IF v_sq.attempt_count >= v_max_attempts THEN
        RAISE EXCEPTION 'Maximum attempts reached for this question';
    END IF;

    IF v_sq.version_id IS NOT NULL THEN
        SELECT r.* INTO v_q FROM public.question_versions v,
            LATERAL jsonb_populate_record(NULL::public.questions, v.content) r WHERE v.id = v_sq.version_id;
    ELSE
        SELECT * INTO v_q FROM public.questions WHERE id = p_question_id;
    END IF;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found';
    END IF;

    IF public.answer_key_locked_for(v_uid, v_q.test_id) THEN
        RAISE EXCEPTION 'Question is locked until its exam is over';
    END IF;

    IF v_q.question_type = 'essay' THEN
        RAISE EXCEPTION 'This question type cannot be checked in practice';
    END IF;

    v_is_correct := coalesce(public.practice_answer_is_correct(v_q, v_answer), false);
    v_finished := v_is_correct OR (v_sq.attempt_count + 1 >= v_max_attempts);

    UPDATE public.session_questions
    SET attempt_count = v_sq.attempt_count + 1,
        is_answered = v_finished,
        answered_at = CASE WHEN v_finished THEN now() ELSE answered_at END
    WHERE id = v_sq.id;

    INSERT INTO public.attempts (user_id, test_id, question_id, session_id, user_answer, is_correct, points_earned)
    VALUES (v_uid, v_q.test_id, p_question_id, p_session_id, v_answer, v_is_correct, CASE WHEN v_is_correct THEN v_q.points ELSE 0 END);

    RETURN jsonb_build_object(
        'isCorrect', v_is_correct,
        'correctOptionIndex', CASE WHEN v_q.question_type IN ('mcq', 'matching', 'true_false')
                                   THEN public.question_correct_index(v_q) ELSE v_q.correct_option_index END,
        'correctAnswer', v_q.correct_answer_text,
        'explanation_uz', v_q.explanation_uz,
        'explanation_ru', v_q.explanation_ru,
        'attemptsLeft', GREATEST(v_max_attempts - (v_sq.attempt_count + 1), 0)
    );
END;
$$;
ALTER FUNCTION public.check_practice_answer(uuid, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_practice_answer(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_practice_answer(uuid, uuid, text) TO authenticated;

DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'learning_today()',
        'learning_setting(text)',
        'learning_is_premium(uuid)',
        'learning_text_key(text)',
        'learning_subject_key(text)',
        'learning_topic_key(text, text)',
        'learning_index_questions(uuid[])',
        'learning_mark_tests(uuid[])',
        'learning_index_changed()',
        'learning_was_served(uuid, uuid)', 'learning_was_answered(uuid, uuid)',
        'learning_can_practise(uuid, uuid)',
        'learning_review_days(integer)',
        'learning_apply_review(uuid, uuid, uuid, boolean, date, boolean)',
        'attempts_to_reviews()',
        'learning_answer_json(public.questions)',
        'learning_charge(uuid, text, integer)',
        'learning_close_session(uuid)',
        'learning_first_answers(uuid, timestamptz)',
        'learning_catalog(boolean)',
        'learning_pool(uuid, jsonb)',
        'learning_start_session(uuid, text, uuid[], jsonb)',
        'learning_session(uuid, uuid)',
        'learning_usage_json(uuid)',
        'learning_finish_session(uuid, uuid)',
        'learning_submit_answer(uuid, uuid, uuid, text, integer)',
        'learning_reviews(uuid, jsonb)',
        'learning_bookmarks(uuid)',
        'learning_topic_stats(uuid, timestamptz)',
        'learning_facts(uuid, timestamptz)',
        'learning_save_goals(uuid, jsonb)',
        'learning_save_plan(uuid, integer, date, jsonb, jsonb, jsonb, text)',
        'ai_explanation_claim(uuid, uuid, uuid, text, text, text)',
        'ai_explanation_allowance(uuid)',
        'ai_explanation_finish(uuid, jsonb, text, text, integer, integer)'
    ] LOOP
        EXECUTE format('DROP FUNCTION IF EXISTS public.%s', f);
    END LOOP;
END $$;

DROP TABLE IF EXISTS public.learning_questions, public.learning_tests;

CREATE SCHEMA learning_data_014;
REVOKE ALL ON SCHEMA learning_data_014 FROM PUBLIC;
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['learning_settings', 'learning_goals', 'learning_usage', 'daily_sets', 'review_items', 'review_log',
                             'study_plans', 'study_plan_tasks', 'ai_explanations', 'ai_explanation_requests'] LOOP
        EXECUTE format('ALTER TABLE public.%I SET SCHEMA learning_data_014', t);
    END LOOP;
END $$;

COMMIT;
