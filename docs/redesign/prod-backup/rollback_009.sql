-- ==============================================================================
-- Rollback of supabase/migrations/009_exam_engine.sql
-- ==============================================================================
-- Returns a 009 database to the 008 schema: functions, policies, columns, constraints,
-- triggers and privileges (verified by tests/db/rollback009.test.js).
--
-- Data that is LOST on rollback (it exists only because of 009):
--   - exam_session_answers (answers of exams still in progress; submitted exams keep
--     their attempts and score),
--   - test_sessions pause/summary columns, attempts.session_id, mock_tests.scoring_config,
--     questions.answer_tolerance.
-- Refused while a question uses a type added by 009 (true_false, numeric, multi_select):
-- change or delete those questions first, or the final ADD CONSTRAINT fails and the
-- whole rollback is cancelled (it runs in one transaction).
--
-- Deploy order: roll the API back to the version before 009 first, then run this.
-- ==============================================================================

BEGIN;

DROP TRIGGER IF EXISTS trg_enforce_session_lifecycle ON public.test_sessions;
DROP FUNCTION IF EXISTS public.enforce_session_lifecycle();

DROP FUNCTION IF EXISTS public.finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer);
DROP FUNCTION IF EXISTS public.list_expired_exam_sessions(uuid, integer);
DROP FUNCTION IF EXISTS public.abandon_exam_session(uuid, uuid);
DROP FUNCTION IF EXISTS public.resume_exam_session(uuid, uuid);
DROP FUNCTION IF EXISTS public.pause_exam_session(uuid, uuid);
DROP FUNCTION IF EXISTS public.save_exam_answers(uuid, uuid, jsonb, integer);
DROP FUNCTION IF EXISTS public.exam_session_state(uuid, uuid);
DROP FUNCTION IF EXISTS public.exam_state_json(public.test_sessions);
DROP FUNCTION IF EXISTS public.exam_close_pause(uuid);
DROP FUNCTION IF EXISTS public.exam_session_is_paused(public.test_sessions);
DROP FUNCTION IF EXISTS public.exam_session_deadline(public.test_sessions);
DROP FUNCTION IF EXISTS public.exam_current_pause_seconds(public.test_sessions);
DROP FUNCTION IF EXISTS public.exam_pause_allowance_seconds();
DROP FUNCTION IF EXISTS public.exam_max_pauses();

-- check_practice_answer exactly as migration 008 defines it.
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

    -- SEC-13: lock the row, so a concurrent call for the same question waits here and then
    -- sees this call's attempt_count.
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

    SELECT * INTO v_q FROM public.questions WHERE id = p_question_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found';
    END IF;

    -- SEC-01/01b: checked at the moment of disclosure, so a question admitted earlier
    -- (before the exam started, or before the test was scheduled) is sealed as well.
    -- Neither the verdict nor the key is returned, and no attempt is counted.
    IF public.answer_key_locked_for(v_uid, v_q.test_id) THEN
        RAISE EXCEPTION 'Question is locked until its exam is over';
    END IF;

    IF v_q.question_type = 'written' THEN
        v_is_correct := lower(v_answer) = ANY (
            SELECT lower(btrim(x)) FROM unnest(string_to_array(coalesce(v_q.correct_answer_text, ''), ',')) AS x
            WHERE btrim(x) <> ''
        );
    ELSE
        v_is_correct := (v_answer ~ '^\d{1,9}$') AND (v_answer::integer = v_q.correct_option_index);
    END IF;
    v_is_correct := coalesce(v_is_correct, false);
    v_finished := v_is_correct OR (v_sq.attempt_count + 1 >= v_max_attempts);

    UPDATE public.session_questions
    SET attempt_count = v_sq.attempt_count + 1,
        is_answered = v_finished,
        answered_at = CASE WHEN v_finished THEN now() ELSE answered_at END
    WHERE id = v_sq.id;

    INSERT INTO public.attempts (user_id, test_id, question_id, user_answer, is_correct, points_earned)
    VALUES (v_uid, v_q.test_id, p_question_id, v_answer, v_is_correct, CASE WHEN v_is_correct THEN v_q.points ELSE 0 END);

    -- Practice mode shows the answer after a check (unchanged product behaviour). This is
    -- only reached for questions whose keys are not sealed; for those, three wrong
    -- answers would reveal the key anyway, so withholding it on attempts 1-2 would add
    -- no confidentiality.
    RETURN jsonb_build_object(
        'isCorrect', v_is_correct,
        'correctOptionIndex', v_q.correct_option_index,
        'correctAnswer', v_q.correct_answer_text,
        'explanation_uz', v_q.explanation_uz,
        'explanation_ru', v_q.explanation_ru,
        'attemptsLeft', GREATEST(v_max_attempts - (v_sq.attempt_count + 1), 0)
    );
END;
$$;
ALTER FUNCTION public.check_practice_answer(uuid, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_practice_answer(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_practice_answer(uuid, uuid, text) TO authenticated;

DROP FUNCTION IF EXISTS public.practice_answer_is_correct(public.questions, text);

DROP TABLE IF EXISTS public.exam_session_answers;

DROP INDEX IF EXISTS public.idx_attempts_session_id;
ALTER TABLE public.attempts DROP COLUMN IF EXISTS session_id;

ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS test_sessions_submit_reason_check;
ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS test_sessions_pause_check;
ALTER TABLE public.test_sessions
    DROP COLUMN IF EXISTS paused_at,
    DROP COLUMN IF EXISTS pause_count,
    DROP COLUMN IF EXISTS paused_seconds,
    DROP COLUMN IF EXISTS submit_reason,
    DROP COLUMN IF EXISTS max_score,
    DROP COLUMN IF EXISTS correct_count,
    DROP COLUMN IF EXISTS answered_count,
    DROP COLUMN IF EXISTS question_total,
    DROP COLUMN IF EXISTS time_spent_seconds;

ALTER TABLE public.mock_tests DROP CONSTRAINT IF EXISTS mock_tests_scoring_config_check;
ALTER TABLE public.mock_tests DROP COLUMN IF EXISTS scoring_config;

ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_answer_tolerance_check;
ALTER TABLE public.questions DROP COLUMN IF EXISTS answer_tolerance;
ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_question_type_check;
ALTER TABLE public.questions ADD CONSTRAINT questions_question_type_check
    CHECK (question_type IN ('mcq', 'written', 'essay', 'multipart_ab', 'matching'));

COMMIT;
