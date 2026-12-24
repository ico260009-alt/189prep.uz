-- ==============================================================================
-- Rollback of supabase/migrations/012_exam_content_integrity.sql
-- ==============================================================================
-- Returns a 012 database to the 011 schema (verified by tests/db/rollback012.test.js).
-- Roll the API/web version back FIRST, then rollback_013.sql if 013 is applied, then this.
--
-- Kept: all results, and every stored exam paper. Papers cannot be recreated, so they move
-- to schema exam_history_012 (no API access) and applying 012 again takes them back. While
-- they are there, questions that students were given still cannot be deleted.
-- Changed: archived questions become 'rejected' and lose the archived mark (011 does not
-- know it). Question numbers stay as 012 left them.
-- Back with 011: incomplete DTM exams can start, repeated numbers are accepted, and deleting
-- a question or test that has no stored paper deletes the answers given to it.
-- ==============================================================================

BEGIN;

DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.test_sessions'::regclass AND attname = 'content_state' AND NOT attisdropped) THEN
        RAISE EXCEPTION 'Migration 013 is applied: run rollback_013.sql first';
    END IF;
END $$;

DROP TRIGGER IF EXISTS trg_questions_before_write ON public.questions;
DROP TRIGGER IF EXISTS trg_questions_write_lock ON public.questions;
DROP TRIGGER IF EXISTS trg_questions_write_lock ON public.mock_tests;
DROP TRIGGER IF EXISTS trg_session_question_version ON public.session_questions;
DROP TRIGGER IF EXISTS trg_protect_exam_history ON public.attempts;
DROP TRIGGER IF EXISTS trg_protect_exam_history ON public.test_sessions;
DROP TRIGGER IF EXISTS trg_protect_exam_history ON public.exam_session_answers;
DROP TRIGGER IF EXISTS trg_protect_exam_history ON public.session_questions;

-- Functions exactly as migrations 008, 009 and 011 define them.
CREATE OR REPLACE FUNCTION public.get_practice_questions(p_session_id uuid)
RETURNS TABLE (
    id uuid, test_id uuid, order_num integer, text text, image_url text, options jsonb,
    points numeric, topic text, subtopic text, difficulty text, status text, question_type text
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Invalid or unauthorized session';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;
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
$$;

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

    SELECT * INTO v_q FROM public.questions WHERE id = p_question_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found';
    END IF;

    IF public.answer_key_locked_for(v_uid, v_q.test_id) THEN
        RAISE EXCEPTION 'Question is locked until its exam is over';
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
        'correctOptionIndex', v_q.correct_option_index,
        'correctAnswer', v_q.correct_answer_text,
        'explanation_uz', v_q.explanation_uz,
        'explanation_ru', v_q.explanation_ru,
        'attemptsLeft', GREATEST(v_max_attempts - (v_sq.attempt_count + 1), 0)
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.practice_answer_is_correct(q public.questions, p_answer text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_answer text := btrim(coalesce(p_answer, ''));
    v_num numeric;
    v_key numeric;
    v_given int[];
    v_expected int[];
    v_key_text text;
BEGIN
    IF v_answer = '' THEN
        RETURN false;
    END IF;
    IF q.question_type = 'written' THEN
        RETURN public.written_answer_matches(q.correct_answer_text, v_answer);
    ELSIF q.question_type = 'numeric' THEN
        v_answer := public.plain_number_text(v_answer);
        v_key_text := public.plain_number_text(q.correct_answer_text);
        IF replace(v_answer, ',', '.') !~ '^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?$'
           OR replace(v_key_text, ',', '.') !~ '^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?$' THEN
            RETURN false;
        END IF;
        v_num := replace(v_answer, ',', '.')::numeric;
        v_key := replace(v_key_text, ',', '.')::numeric;
        RETURN abs(v_num - v_key) <= coalesce(q.answer_tolerance, 0);
    ELSIF q.question_type = 'multi_select' THEN
        IF regexp_replace(v_answer, '[\[\]\s]', '', 'g') !~ '^\d{1,3}(,\d{1,3})*$'
           OR regexp_replace(coalesce(q.correct_answer_text, ''), '[\[\]\s]', '', 'g') !~ '^\d{1,3}(,\d{1,3})*$' THEN
            RETURN false;
        END IF;
        SELECT array_agg(DISTINCT x::int ORDER BY x::int) INTO v_given
        FROM unnest(string_to_array(regexp_replace(v_answer, '[\[\]\s]', '', 'g'), ',')) AS x;
        SELECT array_agg(DISTINCT x::int ORDER BY x::int) INTO v_expected
        FROM unnest(string_to_array(regexp_replace(q.correct_answer_text, '[\[\]\s]', '', 'g'), ',')) AS x;
        RETURN v_given = v_expected;
    ELSE
        RETURN (v_answer ~ '^\d{1,9}$') AND (v_answer::integer = q.correct_option_index);
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_exam_session(p_test_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_test public.mock_tests%ROWTYPE;
    v_is_admin boolean := public.is_admin();
    v_existing uuid;
    v_new_id uuid;
    v_set record;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = auth.uid() AND is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;

    SELECT * INTO v_test FROM public.mock_tests WHERE id = p_test_id;
    IF NOT FOUND OR v_test.duration_minutes IS NULL OR (v_test.is_hidden AND NOT v_is_admin) THEN
        RAISE EXCEPTION 'Test not found';
    END IF;

    -- Resume a still-valid in-progress session (a refresh mid-exam) before the start-time
    -- checks, so a subscription or availability window that ends mid-exam doesn't strand
    -- the student. Only sessions created through the checks below can exist here.
    SELECT id INTO v_existing FROM public.test_sessions
    WHERE user_id = auth.uid() AND test_id = p_test_id AND status = 'in_progress'
      AND session_type = 'exam' AND expires_at > now();
    IF v_existing IS NOT NULL THEN
        RETURN v_existing;
    END IF;

    IF NOT v_is_admin THEN
        IF (v_test.available_from IS NOT NULL AND now() < v_test.available_from)
           OR (v_test.available_until IS NOT NULL AND now() > v_test.available_until) THEN
            RAISE EXCEPTION 'Test is not available at this time';
        END IF;
        IF v_test.is_premium AND NOT public.has_active_subscription() THEN
            RAISE EXCEPTION 'Premium subscription required';
        END IF;
    END IF;

    -- Only approved questions are served (admins included). When unapproved ones leave the
    -- exam short of its declared size, it is refused instead of being served incomplete.
    -- Checked before any other session of this user is abandoned.
    SELECT * INTO v_set FROM public.exam_question_set(p_test_id);
    IF NOT v_set.ready THEN
        RAISE EXCEPTION 'Test is not ready';
    END IF;

    UPDATE public.test_sessions SET status = 'abandoned'
    WHERE user_id = auth.uid() AND status = 'in_progress' AND session_type = 'exam';

    INSERT INTO public.test_sessions (user_id, test_id, status, session_type, started_at, expires_at, question_ids)
    VALUES (auth.uid(), p_test_id, 'in_progress', 'exam', now(), now() + (v_test.duration_minutes || ' minutes')::interval,
            v_set.question_ids)
    RETURNING id INTO v_new_id;

    RETURN v_new_id;
END;
$$;

DROP FUNCTION IF EXISTS public.exam_question_set(uuid);
CREATE OR REPLACE FUNCTION public.exam_question_set(
    p_test_id uuid, OUT question_ids uuid[], OUT held_back integer, OUT declared integer, OUT ready boolean
)
LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT x.ids, x.held, t.question_count,
           x.held = 0 OR (cardinality(x.ids) > 0 AND cardinality(x.ids) >= coalesce(nullif(t.question_count, 0), 2147483647))
    FROM (SELECT coalesce(array_agg(q.id ORDER BY q.order_num NULLS LAST, q.created_at, q.id)
                          FILTER (WHERE q.status IN ('approved', 'published')), '{}') AS ids,
                 (count(*) FILTER (WHERE q.status NOT IN ('approved', 'published')))::integer AS held
          FROM public.questions q WHERE q.test_id = p_test_id) x
    LEFT JOIN public.mock_tests t ON t.id = p_test_id
$$;

DROP FUNCTION IF EXISTS public.finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer, text);
CREATE OR REPLACE FUNCTION public.finalize_exam_session(
    p_session_id uuid,
    p_user_id uuid,
    p_score numeric,
    p_max_score numeric,
    p_correct_count integer,
    p_answered_count integer,
    p_question_total integer,
    p_attempts jsonb,
    p_reason text DEFAULT 'manual',
    p_grace_seconds integer DEFAULT 60
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.test_sessions%ROWTYPE;
    v_end timestamptz;
    v_spent integer;
    v_count integer;
BEGIN
    IF p_reason IS NULL OR p_reason NOT IN ('manual', 'timeout') THEN
        RAISE EXCEPTION 'Invalid submit reason';
    END IF;
    IF p_grace_seconds IS NULL OR p_grace_seconds < 0 OR p_grace_seconds > 600 THEN
        RAISE EXCEPTION 'Invalid grace period';
    END IF;

    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id FOR UPDATE;
    IF NOT FOUND OR s.user_id IS DISTINCT FROM p_user_id OR s.status <> 'in_progress' THEN
        RAISE EXCEPTION 'Invalid, expired, or already submitted session';
    END IF;

    s := public.exam_close_pause(s.id);

    IF p_reason = 'manual' AND s.expires_at IS NOT NULL
       AND now() > s.expires_at + make_interval(secs => p_grace_seconds) THEN
        RAISE EXCEPTION 'Session expired';
    END IF;
    IF p_reason = 'timeout' AND (s.expires_at IS NULL OR now() < s.expires_at) THEN
        RAISE EXCEPTION 'Session has not expired';
    END IF;

    v_end := CASE WHEN s.expires_at IS NULL THEN now() ELSE LEAST(now(), s.expires_at) END;
    v_spent := GREATEST(floor(EXTRACT(EPOCH FROM (v_end - s.started_at)))::integer - s.paused_seconds, 0);

    UPDATE public.test_sessions
    SET status = 'completed', completed_at = v_end, score = p_score, max_score = p_max_score,
        correct_count = p_correct_count, answered_count = p_answered_count,
        question_total = p_question_total, time_spent_seconds = v_spent, submit_reason = p_reason
    WHERE id = s.id;

    INSERT INTO public.attempts (user_id, test_id, question_id, session_id, user_answer, is_correct, points_earned)
    SELECT p_user_id, coalesce(a.test_id, s.test_id), a.question_id, s.id, a.user_answer,
           coalesce(a.is_correct, false), coalesce(a.points_earned, 0)
    FROM jsonb_to_recordset(coalesce(p_attempts, '[]'::jsonb))
         AS a(test_id uuid, question_id uuid, user_answer text, is_correct boolean, points_earned numeric);
    GET DIAGNOSTICS v_count = ROW_COUNT;

    RETURN jsonb_build_object('attempts', v_count, 'timeSpentSeconds', v_spent,
                              'completedAt', v_end, 'reason', p_reason);
END;
$$;

DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY['get_practice_questions(uuid)', 'check_practice_answer(uuid, uuid, text)', 'practice_answer_is_correct(public.questions, text)',
        'create_exam_session(uuid)', 'exam_question_set(uuid)', 'finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer)'] LOOP
        EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    END LOOP;
    GRANT EXECUTE ON FUNCTION public.get_practice_questions(uuid), public.check_practice_answer(uuid, uuid, text), public.create_exam_session(uuid) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.exam_question_set(uuid), public.finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer) TO service_role;
END $$;

DROP FUNCTION IF EXISTS public.exam_session_paper(uuid), public.store_exam_paper(uuid, text), public.store_question_versions(uuid[]),
    public.session_question_version(), public.protect_exam_history(), public.admin_set_question_order(uuid, uuid, integer),
    public.questions_before_write(), public.questions_write_lock(), public.question_content(public.questions), public.exam_question_points(text, integer, numeric),
    public.question_key_problem(public.questions), public.question_correct_index(public.questions), public.question_options(jsonb);

-- Stored papers: out of the way, not deleted. Empty tables are dropped.
DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM public.question_versions) THEN
        CREATE SCHEMA exam_history_012;
        REVOKE ALL ON SCHEMA exam_history_012 FROM PUBLIC;
        CREATE TABLE exam_history_012.session_question_versions AS
            SELECT id, version_id FROM public.session_questions WHERE version_id IS NOT NULL;
        ALTER TABLE public.session_questions DROP COLUMN version_id;
        DROP POLICY IF EXISTS "Admins read question versions" ON public.question_versions;
        DROP POLICY IF EXISTS "Admins read exam papers" ON public.exam_papers;
        ALTER TABLE public.exam_papers SET SCHEMA exam_history_012;
        ALTER TABLE public.question_versions SET SCHEMA exam_history_012;
        ALTER FUNCTION public.refuse_paper_change() SET SCHEMA exam_history_012;
    ELSE
        ALTER TABLE public.session_questions DROP COLUMN version_id;
        DROP TABLE public.exam_papers, public.question_versions;
        DROP FUNCTION public.refuse_paper_change();
    END IF;
END $$;

ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_order_check;
ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_test_order_key;
UPDATE public.questions SET status = 'rejected' WHERE status = 'archived';
ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_status_check;
ALTER TABLE public.questions ADD CONSTRAINT questions_status_check
    CHECK (status IN ('draft', 'pending_review', 'approved', 'published', 'rejected'));
ALTER TABLE public.questions DROP COLUMN IF EXISTS key_type;

DROP INDEX IF EXISTS public.idx_attempts_question_id, public.idx_session_questions_question_id, public.idx_exam_session_answers_question_id;
DO $$
DECLARE r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('attempts', 'question_id', 'questions'), ('attempts', 'test_id', 'mock_tests'),
        ('test_sessions', 'test_id', 'mock_tests'), ('session_questions', 'question_id', 'questions'),
        ('exam_session_answers', 'question_id', 'questions'), ('free_essay_gradings', 'question_id', 'questions')
    ) AS x(tbl, col, ref) LOOP
        EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', r.tbl, r.tbl || '_' || r.col || '_fkey');
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE CASCADE',
                       r.tbl, r.tbl || '_' || r.col || '_fkey', r.col, r.ref);
    END LOOP;
END $$;

COMMIT;
