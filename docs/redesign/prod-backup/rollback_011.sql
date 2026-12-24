-- ==============================================================================
-- Rollback of supabase/migrations/011_admin_content_integrity.sql
-- ==============================================================================
-- Returns an 011 database to the 010 schema (verified by tests/db/rollback011.test.js).
-- Roll the API/web version back FIRST, then run this.
--
-- Lost: test_sessions.question_ids (which questions an exam still in progress was given).
-- Kept: all results. The 'exam-pdfs' bucket and its files also stay, still private;
-- a test whose pdf_url starts with 'exam-pdfs/' shows no PDF until its file is attached
-- again or this version is redeployed. Refused while such a test exists, unless
-- the line marked OVERRIDE is removed.
-- ==============================================================================

BEGIN;

DO $$ BEGIN
    IF to_regclass('public.exam_papers') IS NOT NULL THEN
        RAISE EXCEPTION 'Migration 012 is applied: run rollback_012.sql first';
    END IF;
    IF EXISTS (SELECT 1 FROM public.mock_tests WHERE pdf_url LIKE 'exam-pdfs/%') THEN
        RAISE EXCEPTION 'Tests still use private exam PDFs';  -- OVERRIDE
    END IF;
END $$;

DROP POLICY IF EXISTS "Admins manage exam PDFs" ON storage.objects;

DROP TRIGGER IF EXISTS trg_protect_last_admin ON public.profiles;
DROP FUNCTION IF EXISTS public.protect_last_admin();
DROP TRIGGER IF EXISTS trg_touch_questions ON public.questions;
DROP FUNCTION IF EXISTS public.touch_updated_at();

-- practice_answer_is_correct and save_exam_answers exactly as migration 009 defines them.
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
ALTER FUNCTION public.save_exam_answers(uuid, uuid, jsonb, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.save_exam_answers(uuid, uuid, jsonb, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_exam_answers(uuid, uuid, jsonb, integer) TO service_role;

DROP FUNCTION IF EXISTS public.written_answer_matches(text, text);
DROP FUNCTION IF EXISTS public.written_answer_options(text);
DROP FUNCTION IF EXISTS public.same_written_answer(text, text);
DROP FUNCTION IF EXISTS public.written_answer_text(text);
DROP FUNCTION IF EXISTS public.plain_number_text(text);

-- create_exam_session exactly as migration 003 defines it.
CREATE OR REPLACE FUNCTION public.create_exam_session(p_test_id uuid)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_test public.mock_tests%ROWTYPE;
    v_is_admin boolean := public.is_admin();
    v_existing uuid;
    v_new_id uuid;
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

    UPDATE public.test_sessions SET status = 'abandoned'
    WHERE user_id = auth.uid() AND status = 'in_progress' AND session_type = 'exam';

    INSERT INTO public.test_sessions (user_id, test_id, status, session_type, started_at, expires_at)
    VALUES (auth.uid(), p_test_id, 'in_progress', 'exam', now(), now() + (v_test.duration_minutes || ' minutes')::interval)
    RETURNING id INTO v_new_id;

    RETURN v_new_id;
END;
$$;
ALTER FUNCTION public.create_exam_session(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_exam_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_exam_session(uuid) TO authenticated;

DROP FUNCTION IF EXISTS public.exam_question_set(uuid);
ALTER TABLE public.test_sessions DROP COLUMN IF EXISTS question_ids;

COMMIT;
