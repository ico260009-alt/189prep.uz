-- ==============================================================================
-- 009 — Exam engine: server-side autosave, server pause, timeouts, lifecycle,
--        persistent review data, new question types and scoring options
-- ==============================================================================
-- Roadmap: docs/competitor-analysis/technical-recommendations.md (EX-01 … EX-14).
--
-- Before this migration an exam's answers, countdown and pause lived only in the
-- browser. The database knew when a session started and when it was submitted:
--   - a refresh restarted the countdown from the full duration (the server deadline
--     did not move), and a client-side pause made later submissions fail as expired;
--   - answers were kept in localStorage only, and a session whose page was closed
--     was never graded.
--
-- This migration adds:
--   1. test_sessions: pause state, submit reason and a stored result summary.
--   2. exam_session_answers: the latest answer per question of an in-progress session
--      (written only by the API through save_exam_answers; owners can read their own).
--   3. attempts.session_id, so a submitted attempt can be reviewed again later.
--   4. Functions (service role only): exam_session_state, save_exam_answers,
--      pause_exam_session, resume_exam_session, abandon_exam_session,
--      list_expired_exam_sessions, finalize_exam_session.
--   5. A lifecycle trigger: completed and abandoned are terminal states.
--   6. Question types true_false, numeric (with answer_tolerance) and multi_select,
--      mock_tests.scoring_config, and practice checking for the new types.
--
-- Additive: no existing row is rewritten. finalize_exam_submission (004) is kept
-- unchanged so the previous API version keeps working against this schema.
-- Rollback: docs/redesign/prod-backup/rollback_009.sql
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Columns
-- ------------------------------------------------------------------------------

ALTER TABLE public.test_sessions
    ADD COLUMN IF NOT EXISTS paused_at          timestamptz,
    ADD COLUMN IF NOT EXISTS pause_count        integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS paused_seconds     integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS submit_reason      text,
    ADD COLUMN IF NOT EXISTS max_score          numeric,
    ADD COLUMN IF NOT EXISTS correct_count      integer,
    ADD COLUMN IF NOT EXISTS answered_count     integer,
    ADD COLUMN IF NOT EXISTS question_total     integer,
    ADD COLUMN IF NOT EXISTS time_spent_seconds integer;

ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS test_sessions_pause_check;
ALTER TABLE public.test_sessions ADD CONSTRAINT test_sessions_pause_check
    CHECK (pause_count >= 0 AND paused_seconds >= 0);
ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS test_sessions_submit_reason_check;
ALTER TABLE public.test_sessions ADD CONSTRAINT test_sessions_submit_reason_check
    CHECK (submit_reason IS NULL OR submit_reason IN ('manual', 'timeout'));

ALTER TABLE public.attempts
    ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES public.test_sessions(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_attempts_session_id ON public.attempts (session_id) WHERE session_id IS NOT NULL;

ALTER TABLE public.mock_tests
    ADD COLUMN IF NOT EXISTS scoring_config jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.mock_tests DROP CONSTRAINT IF EXISTS mock_tests_scoring_config_check;
ALTER TABLE public.mock_tests ADD CONSTRAINT mock_tests_scoring_config_check CHECK (
    jsonb_typeof(scoring_config) = 'object'
    AND (NOT scoring_config ? 'multiSelect' OR scoring_config->>'multiSelect' IN ('partial', 'strict'))
    AND (NOT scoring_config ? 'negativeMarking' OR (
        jsonb_typeof(scoring_config->'negativeMarking') = 'number'
        AND (scoring_config->>'negativeMarking')::numeric BETWEEN 0 AND 1))
);

ALTER TABLE public.questions ADD COLUMN IF NOT EXISTS answer_tolerance numeric;
ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_answer_tolerance_check;
ALTER TABLE public.questions ADD CONSTRAINT questions_answer_tolerance_check
    CHECK (answer_tolerance IS NULL OR answer_tolerance >= 0);

-- The question_type CHECK was declared inline in 001 (auto-named); replace it.
DO $$
DECLARE c record;
BEGIN
    FOR c IN
        SELECT con.conname FROM pg_constraint con
        WHERE con.conrelid = 'public.questions'::regclass AND con.contype = 'c'
          AND pg_get_constraintdef(con.oid) LIKE '%question_type%'
    LOOP
        EXECUTE format('ALTER TABLE public.questions DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;
ALTER TABLE public.questions ADD CONSTRAINT questions_question_type_check CHECK (
    question_type IN ('mcq', 'written', 'essay', 'multipart_ab', 'matching', 'true_false', 'numeric', 'multi_select')
);

-- ------------------------------------------------------------------------------
-- 2. In-progress answers
-- ------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.exam_session_answers (
    session_id     uuid NOT NULL REFERENCES public.test_sessions(id) ON DELETE CASCADE,
    question_id    uuid NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    answer         jsonb,                        -- NULL = cleared
    flagged        boolean NOT NULL DEFAULT false,
    time_spent_ms  bigint NOT NULL DEFAULT 0 CHECK (time_spent_ms >= 0 AND time_spent_ms <= 86400000),
    client_seq     bigint NOT NULL DEFAULT 0 CHECK (client_seq >= 0),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, question_id),
    CONSTRAINT exam_session_answers_size_check CHECK (answer IS NULL OR octet_length(answer::text) <= 40000)
);

ALTER TABLE public.exam_session_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_session_answers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Read own exam answers" ON public.exam_session_answers;
CREATE POLICY "Read own exam answers" ON public.exam_session_answers
    FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS "Admins read exam answers" ON public.exam_session_answers;
CREATE POLICY "Admins read exam answers" ON public.exam_session_answers
    FOR SELECT TO authenticated USING (public.is_admin());
-- Writes go through save_exam_answers (service role) only. RLS already denies them
-- (no write policy); the privileges are revoked as well.
REVOKE ALL ON public.exam_session_answers FROM anon, authenticated;
GRANT SELECT ON public.exam_session_answers TO authenticated;
GRANT ALL ON public.exam_session_answers TO service_role;

-- ------------------------------------------------------------------------------
-- 3. Pause rules and the effective deadline
-- ------------------------------------------------------------------------------
-- At most 2 pauses and 300 seconds of pause in total per session (the rule the exam
-- screen has shown since before this migration, now enforced). While a session is
-- paused its deadline is not stored: it is expires_at plus the time paused so far,
-- capped by the allowance left. A pause that outlives the allowance therefore ends by
-- itself, and the clock runs again without any request.

CREATE OR REPLACE FUNCTION public.exam_max_pauses() RETURNS integer
LANGUAGE sql IMMUTABLE AS $$ SELECT 2 $$;
CREATE OR REPLACE FUNCTION public.exam_pause_allowance_seconds() RETURNS integer
LANGUAGE sql IMMUTABLE AS $$ SELECT 300 $$;

-- Seconds of pause the running pause may still use (0 when not paused).
CREATE OR REPLACE FUNCTION public.exam_current_pause_seconds(s public.test_sessions)
RETURNS numeric LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT CASE WHEN s.paused_at IS NULL THEN 0
        ELSE LEAST(
            GREATEST(EXTRACT(EPOCH FROM (now() - s.paused_at)), 0),
            GREATEST(public.exam_pause_allowance_seconds() - s.paused_seconds, 0))
    END
$$;

CREATE OR REPLACE FUNCTION public.exam_session_deadline(s public.test_sessions)
RETURNS timestamptz LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT CASE WHEN s.expires_at IS NULL THEN NULL
        ELSE s.expires_at + make_interval(secs => public.exam_current_pause_seconds(s))
    END
$$;

CREATE OR REPLACE FUNCTION public.exam_session_is_paused(s public.test_sessions)
RETURNS boolean LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT s.paused_at IS NOT NULL
       AND EXTRACT(EPOCH FROM (now() - s.paused_at)) < GREATEST(public.exam_pause_allowance_seconds() - s.paused_seconds, 0)
$$;

-- Folds a running (or lapsed) pause into expires_at/paused_seconds. Caller holds the
-- row lock. Returns the updated row.
CREATE OR REPLACE FUNCTION public.exam_close_pause(p_session_id uuid)
RETURNS public.test_sessions LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.test_sessions%ROWTYPE;
    v_elapsed numeric;
BEGIN
    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id;
    IF s.paused_at IS NULL THEN
        RETURN s;
    END IF;
    v_elapsed := public.exam_current_pause_seconds(s);
    UPDATE public.test_sessions
    SET expires_at = CASE WHEN expires_at IS NULL THEN NULL ELSE expires_at + make_interval(secs => v_elapsed) END,
        paused_seconds = LEAST(paused_seconds + ceil(v_elapsed)::integer, public.exam_pause_allowance_seconds()),
        paused_at = NULL
    WHERE id = p_session_id
    RETURNING * INTO s;
    RETURN s;
END;
$$;

CREATE OR REPLACE FUNCTION public.exam_state_json(s public.test_sessions)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT jsonb_build_object(
        'sessionId', s.id,
        'testId', s.test_id,
        'sessionType', s.session_type,
        'status', s.status,
        'startedAt', s.started_at,
        'deadline', public.exam_session_deadline(s),
        'serverNow', now(),
        'paused', public.exam_session_is_paused(s),
        'pausedAt', CASE WHEN public.exam_session_is_paused(s) THEN s.paused_at END,
        'pauseCount', s.pause_count,
        'pausedSeconds', s.paused_seconds + floor(public.exam_current_pause_seconds(s))::integer,
        'maxPauses', public.exam_max_pauses(),
        'pauseAllowanceSeconds', public.exam_pause_allowance_seconds(),
        'expired', s.status = 'in_progress' AND s.expires_at IS NOT NULL AND now() >= public.exam_session_deadline(s),
        'submitReason', s.submit_reason
    )
$$;

-- ------------------------------------------------------------------------------
-- 4. Service-role functions used by server.js
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.exam_session_state(p_session_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.test_sessions%ROWTYPE;
BEGIN
    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id;
    IF NOT FOUND OR s.user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'Invalid session';
    END IF;
    RETURN public.exam_state_json(s);
END;
$$;

-- p_items: [{question_id, answer (jsonb or null), flagged, time_spent_ms, client_seq}]
-- An item is applied only if its client_seq is newer than the stored one, so a late,
-- out-of-order request never overwrites a newer answer. The whole batch is refused if
-- the session is not the caller's, not in progress, paused, past its deadline (plus a
-- small grace for requests in flight), or if any question is not part of the session.
CREATE OR REPLACE FUNCTION public.save_exam_answers(
    p_session_id uuid, p_user_id uuid, p_items jsonb, p_grace_seconds integer DEFAULT 10
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.test_sessions%ROWTYPE;
    v_total integer;
    v_saved integer;
    v_foreign integer;
    v_invalid integer;
    v_distinct integer;
BEGIN
    IF p_grace_seconds IS NULL OR p_grace_seconds < 0 OR p_grace_seconds > 120 THEN
        RAISE EXCEPTION 'Invalid grace period';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
        RAISE EXCEPTION 'Invalid answers';
    END IF;
    v_total := jsonb_array_length(p_items);
    IF v_total > 200 THEN
        RAISE EXCEPTION 'Too many answers';
    END IF;

    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id FOR UPDATE;
    IF NOT FOUND OR s.user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'Invalid session';
    END IF;
    IF s.status <> 'in_progress' THEN
        RAISE EXCEPTION 'Session is not in progress';
    END IF;
    IF public.exam_session_is_paused(s) THEN
        RAISE EXCEPTION 'Session is paused';
    END IF;
    IF s.expires_at IS NOT NULL
       AND now() > public.exam_session_deadline(s) + make_interval(secs => p_grace_seconds) THEN
        RAISE EXCEPTION 'Session expired';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id AND is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;

    IF v_total = 0 THEN
        RETURN jsonb_build_object('saved', 0, 'ignored', 0, 'state', public.exam_state_json(s));
    END IF;

    -- Latest item per question (a batch may repeat a question).
    WITH items AS (
        SELECT DISTINCT ON (i.question_id) i.question_id, i.client_seq
        FROM jsonb_to_recordset(p_items) AS i(question_id uuid, client_seq bigint)
        ORDER BY i.question_id, i.client_seq DESC NULLS LAST
    )
    SELECT count(*) FILTER (WHERE question_id IS NULL OR client_seq IS NULL OR client_seq < 0),
           count(*) FILTER (WHERE question_id IS NOT NULL AND (
               (s.session_type = 'exam' AND NOT EXISTS (
                    SELECT 1 FROM public.questions q WHERE q.id = items.question_id AND q.test_id = s.test_id))
            OR (s.session_type <> 'exam' AND NOT EXISTS (
                    SELECT 1 FROM public.session_questions sq
                    WHERE sq.session_id = s.id AND sq.question_id = items.question_id)))),
           count(*)
    INTO v_invalid, v_foreign, v_distinct
    FROM items;
    IF v_invalid > 0 THEN
        RAISE EXCEPTION 'Invalid answers';
    END IF;
    IF v_foreign > 0 THEN
        RAISE EXCEPTION 'Question not in this session';
    END IF;

    INSERT INTO public.exam_session_answers AS a
        (session_id, question_id, user_id, answer, flagged, time_spent_ms, client_seq, updated_at)
    SELECT s.id, i.question_id, s.user_id,
           CASE WHEN i.answer = 'null'::jsonb THEN NULL ELSE i.answer END,
           coalesce(i.flagged, false),
           LEAST(GREATEST(coalesce(i.time_spent_ms, 0), 0), 86400000),
           i.client_seq, now()
    FROM (
        SELECT DISTINCT ON (r.question_id) r.*
        FROM jsonb_to_recordset(p_items)
             AS r(question_id uuid, answer jsonb, flagged boolean, time_spent_ms bigint, client_seq bigint)
        ORDER BY r.question_id, r.client_seq DESC NULLS LAST
    ) i
    ON CONFLICT (session_id, question_id) DO UPDATE
    SET answer = EXCLUDED.answer,
        flagged = EXCLUDED.flagged,
        time_spent_ms = GREATEST(a.time_spent_ms, EXCLUDED.time_spent_ms),
        client_seq = EXCLUDED.client_seq,
        updated_at = now()
    WHERE a.client_seq < EXCLUDED.client_seq;
    GET DIAGNOSTICS v_saved = ROW_COUNT;

    RETURN jsonb_build_object('saved', v_saved, 'ignored', v_distinct - v_saved,
                              'state', public.exam_state_json(s));
END;
$$;

CREATE OR REPLACE FUNCTION public.pause_exam_session(p_session_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.test_sessions%ROWTYPE;
BEGIN
    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id FOR UPDATE;
    IF NOT FOUND OR s.user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'Invalid session';
    END IF;
    IF s.status <> 'in_progress' THEN
        RAISE EXCEPTION 'Session is not in progress';
    END IF;
    IF s.expires_at IS NULL THEN
        RAISE EXCEPTION 'This session has no timer';
    END IF;
    IF public.exam_session_is_paused(s) THEN
        RETURN public.exam_state_json(s);              -- idempotent
    END IF;
    s := public.exam_close_pause(s.id);                -- a lapsed pause is folded first
    IF now() >= s.expires_at THEN
        RAISE EXCEPTION 'Session expired';
    END IF;
    IF s.pause_count >= public.exam_max_pauses() OR s.paused_seconds >= public.exam_pause_allowance_seconds() THEN
        RAISE EXCEPTION 'Pause limit reached';
    END IF;
    UPDATE public.test_sessions SET paused_at = now(), pause_count = pause_count + 1
    WHERE id = s.id RETURNING * INTO s;
    RETURN public.exam_state_json(s);
END;
$$;

CREATE OR REPLACE FUNCTION public.resume_exam_session(p_session_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.test_sessions%ROWTYPE;
BEGIN
    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id FOR UPDATE;
    IF NOT FOUND OR s.user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'Invalid session';
    END IF;
    IF s.status <> 'in_progress' THEN
        RAISE EXCEPTION 'Session is not in progress';
    END IF;
    s := public.exam_close_pause(s.id);                -- idempotent when not paused
    RETURN public.exam_state_json(s);
END;
$$;

CREATE OR REPLACE FUNCTION public.abandon_exam_session(p_session_id uuid, p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.test_sessions%ROWTYPE;
BEGIN
    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id FOR UPDATE;
    IF NOT FOUND OR s.user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'Invalid session';
    END IF;
    IF s.status = 'abandoned' THEN
        RETURN public.exam_state_json(s);              -- idempotent
    END IF;
    IF s.status <> 'in_progress' THEN
        RAISE EXCEPTION 'Session is not in progress';
    END IF;
    UPDATE public.test_sessions SET status = 'abandoned', paused_at = NULL
    WHERE id = s.id RETURNING * INTO s;
    RETURN public.exam_state_json(s);
END;
$$;

-- The caller's in-progress sessions whose deadline (plus grace) has passed: the API
-- grades them from their saved answers (finalize_exam_session, reason 'timeout').
-- Only sessions with at least one autosaved answer: a session left before this
-- migration (or opened and never answered) is not turned into a 0-point result.
CREATE OR REPLACE FUNCTION public.list_expired_exam_sessions(p_user_id uuid, p_grace_seconds integer DEFAULT 60)
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT s.id FROM public.test_sessions s
    WHERE s.user_id = p_user_id AND s.status = 'in_progress' AND s.expires_at IS NOT NULL
      AND now() > public.exam_session_deadline(s) + make_interval(secs => GREATEST(coalesce(p_grace_seconds, 60), 0))
      AND EXISTS (SELECT 1 FROM public.exam_session_answers a WHERE a.session_id = s.id)
    ORDER BY s.started_at
    LIMIT 20
$$;

-- Completes a session with a score computed by the API, and writes the attempts, in
-- one transaction. p_reason 'manual': the student submitted; refused after the deadline
-- plus grace (the API then grades the saved answers as a timeout). p_reason 'timeout':
-- only once the deadline has passed. Time spent excludes pauses and stops at the deadline.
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
    FOREACH f IN ARRAY ARRAY[
        'public.exam_close_pause(uuid)',
        'public.exam_session_state(uuid, uuid)',
        'public.save_exam_answers(uuid, uuid, jsonb, integer)',
        'public.pause_exam_session(uuid, uuid)',
        'public.resume_exam_session(uuid, uuid)',
        'public.abandon_exam_session(uuid, uuid)',
        'public.list_expired_exam_sessions(uuid, integer)',
        'public.finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer)'
    ] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END LOOP;
    -- Helpers, called only from the functions above (which run as postgres).
    FOREACH f IN ARRAY ARRAY[
        'public.exam_max_pauses()',
        'public.exam_pause_allowance_seconds()',
        'public.exam_current_pause_seconds(public.test_sessions)',
        'public.exam_session_deadline(public.test_sessions)',
        'public.exam_session_is_paused(public.test_sessions)',
        'public.exam_state_json(public.test_sessions)'
    ] LOOP
        EXECUTE format('ALTER FUNCTION %s OWNER TO postgres', f);
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 5. Lifecycle: completed and abandoned are terminal
-- ------------------------------------------------------------------------------
-- Valid: in_progress -> completed | abandoned. A completed session's score, owner and
-- test cannot be changed by an end-user role (an admin through the API included);
-- the service role and SECURITY DEFINER functions (owned by postgres) can, for an
-- audited re-grade.

CREATE OR REPLACE FUNCTION public.enforce_session_lifecycle() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF OLD.status IN ('completed', 'abandoned') AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Invalid session transition: % -> %', OLD.status, NEW.status;
    END IF;
    IF OLD.status = 'completed'
       AND (NEW.score IS DISTINCT FROM OLD.score OR NEW.user_id IS DISTINCT FROM OLD.user_id
            OR NEW.test_id IS DISTINCT FROM OLD.test_id OR NEW.max_score IS DISTINCT FROM OLD.max_score)
       AND current_user NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
        RAISE EXCEPTION 'A completed session''s result cannot be changed';
    END IF;
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.enforce_session_lifecycle() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.enforce_session_lifecycle() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_enforce_session_lifecycle ON public.test_sessions;
CREATE TRIGGER trg_enforce_session_lifecycle
    BEFORE UPDATE ON public.test_sessions
    FOR EACH ROW EXECUTE FUNCTION public.enforce_session_lifecycle();

-- ------------------------------------------------------------------------------
-- 6. Practice checking for the new question types
-- ------------------------------------------------------------------------------
-- Same rules as lib/scoring.js gradeQuestion (exact correctness; partial credit is an
-- exam-only feature):
--   numeric:      |answer - key| <= answer_tolerance (0 when NULL); "3,5" means 3.5
--   multi_select: the set of chosen option indices equals the key's set. The key is a
--                 JSON array of indices in correct_answer_text; the answer is a JSON
--                 array or a comma-separated list of indices
--   true_false, mcq, matching: the option index
--   written:      unchanged (comma-separated accepted answers, case-insensitive)

CREATE OR REPLACE FUNCTION public.practice_answer_is_correct(q public.questions, p_answer text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_answer text := btrim(coalesce(p_answer, ''));
    v_num numeric;
    v_key numeric;
    v_given int[];
    v_expected int[];
BEGIN
    IF v_answer = '' THEN
        RETURN false;
    END IF;
    IF q.question_type = 'written' THEN
        RETURN lower(v_answer) = ANY (
            SELECT lower(btrim(x)) FROM unnest(string_to_array(coalesce(q.correct_answer_text, ''), ',')) AS x
            WHERE btrim(x) <> '');
    ELSIF q.question_type = 'numeric' THEN
        IF replace(v_answer, ',', '.') !~ '^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?$'
           OR replace(btrim(coalesce(q.correct_answer_text, '')), ',', '.') !~ '^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?$' THEN
            RETURN false;
        END IF;
        v_num := replace(v_answer, ',', '.')::numeric;
        v_key := replace(btrim(q.correct_answer_text), ',', '.')::numeric;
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
ALTER FUNCTION public.practice_answer_is_correct(public.questions, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.practice_answer_is_correct(public.questions, text) FROM PUBLIC, anon, authenticated;

-- check_practice_answer as in 008, with the grading step moved to the helper above.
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
ALTER FUNCTION public.check_practice_answer(uuid, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_practice_answer(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_practice_answer(uuid, uuid, text) TO authenticated;

COMMIT;
