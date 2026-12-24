-- ==============================================================================
-- 011 — Admin content integrity (P0 of the admin panel audit)
-- ==============================================================================
--   1. Exams serve approved questions only, and a session keeps the question list it
--      started with (test_sessions.question_ids).
--   2. Written answers: decimal commas, apostrophe styles, spaces and minus signs.
--   3. questions.updated_at moves on every change, so the editor can detect conflicts.
--   4. The last active admin cannot be demoted, blocked or deleted.
--   5. A private storage bucket for exam PDFs (admins write; students get a short-lived
--      link from the API after an access check).
--
-- Data written: test_sessions.question_ids of exams still in progress is filled with the
-- questions they were showing, so an exam under way does not change. No question,
-- attempt, score or completed session is touched, and no question is approved.
--
-- Deploy order: apply this migration BEFORE the API/web version that uses it.
-- Rollback: docs/redesign/prod-backup/rollback_011.sql
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Approved questions only; the question list is fixed when the session starts
-- ------------------------------------------------------------------------------
ALTER TABLE public.test_sessions ADD COLUMN IF NOT EXISTS question_ids uuid[];
COMMENT ON COLUMN public.test_sessions.question_ids IS
    'Questions of an exam session, in order, fixed at start. NULL: practice, or finished before migration 011.';

UPDATE public.test_sessions s
SET question_ids = (SELECT array_agg(q.id ORDER BY q.order_num NULLS LAST, q.created_at, q.id)
                    FROM public.questions q WHERE q.test_id = s.test_id)
WHERE s.status = 'in_progress' AND s.session_type = 'exam' AND s.question_ids IS NULL;

-- ready is false when unapproved questions leave the exam empty or below its declared
-- size (any unapproved question, if no size is declared). A test that is short without
-- having unapproved questions is still served; the API reports both counts.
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
ALTER FUNCTION public.exam_question_set(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.exam_question_set(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exam_question_set(uuid) TO service_role;

-- As in 003, plus the question set.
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
ALTER FUNCTION public.create_exam_session(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_exam_session(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_exam_session(uuid) TO authenticated;

-- As in 009, plus: only questions of the session's fixed list are accepted.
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
                    SELECT 1 FROM public.questions q WHERE q.id = items.question_id AND q.test_id = s.test_id
                      AND (s.question_ids IS NULL OR q.id = ANY (s.question_ids))))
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

-- ------------------------------------------------------------------------------
-- 2. Written answers. Same rules as shared/writtenAnswer.js; tests/db/admin_integrity.test.js
--    runs one table of cases through both.
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.plain_number_text(t text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE WHEN x ~ '^[-+]?\d{1,3}( \d{3})+([.,]\d+)?$' THEN replace(x, ' ', '') ELSE x END
    FROM (SELECT btrim(regexp_replace(translate(coalesce(t, ''), U&'\2212\2013\2014\2010\2011\FE63\FF0D', '-------'),
                                      U&'[\0009-\000D\0020\00A0\2000-\200B\202F\205F\3000]+', ' ', 'g')) AS x) s
$$;
ALTER FUNCTION public.plain_number_text(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.plain_number_text(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.plain_number_text(text) TO service_role;

-- One spelling for equal text: case, apostrophes, minus signs, spaces, superscripts and a
-- single decimal comma.
CREATE OR REPLACE FUNCTION public.written_answer_text(t text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    x text := public.plain_number_text(t);
BEGIN
    x := lower(translate(x, U&'\2018\2019\201B\02BB\02BC\02B9\0060\00B4\2032\FF07', ''''''''''''''''''''''));
    x := regexp_replace(x, U&'([\2070\00B9\00B2\00B3\2074-\2079\207A\207B]+)', '^\1', 'g');
    x := translate(x, U&'\2070\00B9\00B2\00B3\2074\2075\2076\2077\2078\2079\207A\207B', '0123456789+-');
    x := regexp_replace(x, '\s*([-+*/^=<>(),;:\[\]{}|≤≥≠])\s*', '\1', 'g');
    IF x !~ '[(\[{]' AND (SELECT count(*) FROM regexp_matches(x, '\d,(?=\d)', 'g')) = 1
       AND x !~ '^[-+]?[1-9]\d{0,2},\d\d0$' THEN
        x := regexp_replace(x, '(\d),(\d)', '\1.\2');
    END IF;
    RETURN x;
END;
$$;
ALTER FUNCTION public.written_answer_text(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.written_answer_text(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.written_answer_text(text) TO service_role;

-- True when two single answers mean the same: equal text, or equal value where at most one
-- of them is a fraction ("0,5" = "1/2", but "50/100" is not "1/2").
CREATE OR REPLACE FUNCTION public.same_written_answer(p_key text, p_answer text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v text[] := ARRAY[public.written_answer_text(p_key), public.written_answer_text(p_answer)];
    n numeric[] := '{}'; d numeric[] := '{}';
    x text;
BEGIN
    IF v[1] = '' OR v[2] = '' THEN RETURN false; END IF;
    IF v[1] = v[2] THEN RETURN true; END IF;
    FOREACH x IN ARRAY v LOOP
        IF length(x) > 40 THEN RETURN false; END IF;
        IF x ~ '^[-+]?\d{1,3}(,\d{3})+$' THEN x := replace(x, ',', ''); END IF;
        IF x ~ '^[-+]?(\d+(\.\d*)?|\.\d+)$' THEN
            n := n || x::numeric; d := d || 1::numeric;
        ELSIF x ~ '^[-+]?\d+/\d+$' AND split_part(x, '/', 2)::numeric <> 0 THEN
            n := n || split_part(x, '/', 1)::numeric; d := d || split_part(x, '/', 2)::numeric;
        ELSE
            RETURN false;
        END IF;
    END LOOP;
    IF position('/' in v[1]) > 0 AND position('/' in v[2]) > 0 THEN RETURN false; END IF;
    IF position('/' in v[2]) > 0 AND gcd(n[2], d[2]) <> 1 THEN RETURN false; END IF;
    RETURN n[1] * d[2] = n[2] * d[1];
END;
$$;
ALTER FUNCTION public.same_written_answer(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.same_written_answer(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.same_written_answer(text, text) TO service_role;

-- Splits a key into its accepted answers. Commas separate them, except inside brackets
-- and between two digits ("3,5" is one number; "5, 6" and "1,2,3" are lists).
CREATE OR REPLACE FUNCTION public.written_answer_options(p_key text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    k text := btrim(coalesce(p_key, ''));
    parts text[] := '{}'; res text[] := '{}';
    cur text := ''; ch text; depth integer := 0; i integer; part text;
BEGIN
    FOR i IN 1..length(k) LOOP
        ch := substr(k, i, 1);
        IF ch IN ('(', '[', '{') THEN depth := depth + 1;
        ELSIF ch IN (')', ']', '}') THEN depth := greatest(depth - 1, 0);
        END IF;
        IF ch = ',' AND depth = 0
           AND NOT (i > 1 AND substr(k, i - 1, 1) ~ '[0-9]' AND substr(k, i + 1, 1) ~ '[0-9]') THEN
            parts := parts || cur; cur := '';
        ELSE
            cur := cur || ch;
        END IF;
    END LOOP;
    parts := parts || cur;
    FOREACH part IN ARRAY parts LOOP
        part := btrim(part);
        IF part ~ '^[-+]?[0-9./]+(,[-+]?[0-9./]+){2,}$'
           AND NOT (part ~ '^[-+]?\d{1,3}(,\d{3})+$' AND part ~ ',000(,|$)') THEN
            res := res || string_to_array(part, ',');
        ELSIF part <> '' THEN
            res := res || part;
        END IF;
    END LOOP;
    RETURN res;
END;
$$;
ALTER FUNCTION public.written_answer_options(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.written_answer_options(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.written_answer_options(text) TO service_role;

CREATE OR REPLACE FUNCTION public.written_answer_matches(p_key text, p_answer text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT EXISTS (SELECT 1 FROM unnest(public.written_answer_options(p_key)) AS o
                   WHERE public.same_written_answer(o, p_answer))
$$;
ALTER FUNCTION public.written_answer_matches(text, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.written_answer_matches(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.written_answer_matches(text, text) TO service_role;

-- As in 009, with the rules above for written and numeric answers.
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
ALTER FUNCTION public.practice_answer_is_correct(public.questions, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.practice_answer_is_correct(public.questions, text) FROM PUBLIC, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. questions.updated_at changes with the row
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.touch_updated_at() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    NEW.updated_at := clock_timestamp();
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.touch_updated_at() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.touch_updated_at() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_touch_questions ON public.questions;
CREATE TRIGGER trg_touch_questions
    BEFORE UPDATE ON public.questions
    FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- ------------------------------------------------------------------------------
-- 4. The last active admin
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_last_admin() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF OLD.role = 'admin' AND NOT OLD.is_suspended
       AND (TG_OP = 'DELETE' OR NEW.role IS DISTINCT FROM 'admin' OR NEW.is_suspended) THEN
        -- One at a time, so two admins removing each other cannot both succeed.
        PERFORM pg_advisory_xact_lock(hashtext('public.protect_last_admin'));
        IF NOT EXISTS (SELECT 1 FROM public.profiles
                       WHERE role = 'admin' AND NOT is_suspended AND id <> OLD.id) THEN
            RAISE EXCEPTION 'Last active admin cannot be removed';
        END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.protect_last_admin() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.protect_last_admin() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_protect_last_admin ON public.profiles;
CREATE TRIGGER trg_protect_last_admin
    BEFORE UPDATE OR DELETE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.protect_last_admin();

-- ------------------------------------------------------------------------------
-- 5. Private bucket for exam PDFs. mock_tests.pdf_url holds 'exam-pdfs/<path>'.
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public) VALUES ('exam-pdfs', 'exam-pdfs', false)
ON CONFLICT (id) DO UPDATE SET public = false;

DROP POLICY IF EXISTS "Admins manage exam PDFs" ON storage.objects;
CREATE POLICY "Admins manage exam PDFs" ON storage.objects
    FOR ALL TO authenticated
    USING (bucket_id = 'exam-pdfs' AND public.is_admin())
    WITH CHECK (bucket_id = 'exam-pdfs' AND public.is_admin());

COMMIT;
