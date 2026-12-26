-- ==============================================================================
-- Rollback of supabase/migrations/013_final_grading_integrity.sql
-- ==============================================================================
-- Returns a 013 database to the 012 schema (verified by tests/db/rollback013.test.js).
-- Roll the API/web version back FIRST, then run this. To go further back, run rollback_012.sql
-- after this one, not instead of it.
--
-- Kept: all results, papers and question versions. Written to schema exam_history_013 (no API
-- access) only when there is something 013 could not work out again: sessions that must have a
-- paper but whose paper is missing, and which questions are archived (rollback_012 turns those
-- into 'rejected'). Applying 013 again takes both back.
-- Back with 012: a session whose paper cannot be read is graded from the current questions,
-- "1,250" and "1,251" are read differently, and incomplete questions count for exams.
-- ==============================================================================

BEGIN;

DO $$ BEGIN
    IF to_regclass('public.learning_settings') IS NOT NULL THEN
        RAISE EXCEPTION 'Migration 014 is applied: run rollback_014.sql first';
    END IF;
END $$;

CREATE SCHEMA exam_history_013;
REVOKE ALL ON SCHEMA exam_history_013 FROM PUBLIC;
CREATE TABLE exam_history_013.session_states AS
    SELECT s.id, s.content_state FROM public.test_sessions s
    WHERE s.content_state <> 'legacy'
      AND NOT EXISTS (SELECT 1 FROM public.exam_papers p WHERE p.session_id = s.id)
      AND (NOT EXISTS (SELECT 1 FROM public.session_questions sq WHERE sq.session_id = s.id)
           OR EXISTS (SELECT 1 FROM public.session_questions sq WHERE sq.session_id = s.id AND sq.version_id IS NULL));
CREATE TABLE exam_history_013.archived_questions AS SELECT id FROM public.questions WHERE status = 'archived';
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM exam_history_013.session_states) AND NOT EXISTS (SELECT 1 FROM exam_history_013.archived_questions) THEN
        DROP SCHEMA exam_history_013 CASCADE;
    END IF;
END $$;

DROP TRIGGER IF EXISTS trg_keep_content_state ON public.test_sessions;

-- Functions exactly as migrations 008, 011 and 012 define them.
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

CREATE OR REPLACE FUNCTION public.create_practice_session(p_question_ids uuid[])
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_session_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;
    IF p_question_ids IS NULL OR array_length(p_question_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'No questions provided';
    END IF;
    IF array_length(p_question_ids, 1) > 200 THEN
        RAISE EXCEPTION 'Too many questions';
    END IF;

    INSERT INTO public.test_sessions (user_id, status, session_type, started_at)
    VALUES (v_uid, 'in_progress', 'practice', now())
    RETURNING id INTO v_session_id;

    -- Accessible now (free/visible test, or an active subscription), or previously served
    -- to this user (retrying their own mistakes / bookmarks) - and in both cases never a
    -- question whose answer key is sealed for this user (SEC-01).
    INSERT INTO public.session_questions (session_id, question_id)
    SELECT v_session_id, q.id
    FROM public.questions q
    WHERE q.id = ANY (p_question_ids) AND q.status IN ('approved', 'published')
      AND (public.can_access_test(q.test_id) OR public.was_served_question(q.id))
      AND NOT public.answer_key_locked_for(v_uid, q.test_id)
    ON CONFLICT (session_id, question_id) DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM public.session_questions WHERE session_id = v_session_id) THEN
        DELETE FROM public.test_sessions WHERE id = v_session_id;
        RAISE EXCEPTION 'No accessible questions in this selection';
    END IF;

    RETURN v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.generate_random_practice_session(
    p_subject text, p_difficulties text[], p_limit integer
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_uid uuid := auth.uid();
    v_session_id uuid;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Not authenticated';
    END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid AND is_suspended) THEN
        RAISE EXCEPTION 'Account suspended';
    END IF;
    -- Existing bound from 001/003, kept (SEC-18: this cap was verified, not changed).
    IF p_limit IS NULL OR p_limit <= 0 OR p_limit > 200 THEN
        RAISE EXCEPTION 'Invalid question count requested';
    END IF;

    INSERT INTO public.test_sessions (user_id, status, session_type, started_at)
    VALUES (v_uid, 'in_progress', 'practice', now())
    RETURNING id INTO v_session_id;

    INSERT INTO public.session_questions (session_id, question_id)
    SELECT v_session_id, q.id
    FROM public.questions q
    JOIN public.mock_tests mt ON mt.id = q.test_id
    WHERE q.status IN ('approved', 'published')
      AND public.can_access_test(mt.id)
      AND NOT public.answer_key_locked_for(v_uid, mt.id)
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
$$;

CREATE OR REPLACE FUNCTION public.question_key_problem(q public.questions)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_n integer := coalesce(jsonb_array_length(public.question_options(q.options)), 0);
    v_key text := coalesce(q.correct_answer_text, '');
    v_json jsonb;
BEGIN
    IF q.question_type IN ('mcq', 'matching', 'true_false') THEN
        IF q.question_type = 'true_false' AND v_n <> 2 THEN RETURN 'options'; END IF;
        IF public.question_correct_index(q) IS NULL THEN RETURN 'no_key'; END IF;
    ELSIF q.question_type = 'numeric' THEN
        IF replace(public.plain_number_text(v_key), ',', '.') !~ '^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d{1,3})?$' THEN RETURN 'no_key'; END IF;
        IF q.answer_tolerance < 0 THEN RETURN 'tolerance'; END IF;
    ELSIF q.question_type = 'multi_select' THEN
        v_key := regexp_replace(v_key, '[\[\]\s]', '', 'g');
        IF v_key !~ '^\d{1,3}(,\d{1,3})*$' THEN RETURN 'no_key'; END IF;
        IF EXISTS (SELECT 1 FROM unnest(string_to_array(v_key, ',')) x WHERE x::integer >= v_n) THEN RETURN 'key_range'; END IF;
    ELSIF q.question_type = 'written' THEN
        IF cardinality(public.written_answer_options(v_key)) = 0 THEN RETURN 'no_key'; END IF;
    ELSIF q.question_type = 'multipart_ab' THEN
        BEGIN v_json := v_key::jsonb; EXCEPTION WHEN OTHERS THEN RETURN 'no_key'; END;
        IF jsonb_typeof(v_json) IS DISTINCT FROM 'object'
           OR btrim(coalesce(v_json->>'a', '')) = '' OR btrim(coalesce(v_json->>'b', '')) = '' THEN RETURN 'no_key'; END IF;
    END IF;
    RETURN NULL;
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
    ELSIF q.question_type IN ('mcq', 'matching', 'true_false') THEN
        RETURN v_answer ~ '^\d{1,3}$' AND coalesce(v_answer::integer = public.question_correct_index(q), false);
    END IF;
    RETURN false;
END;
$$;

CREATE OR REPLACE FUNCTION public.questions_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_problem text;
    v_choice boolean := NEW.question_type IN ('mcq', 'matching', 'true_false');
    v_key_touched boolean := true;
    v_index integer;
BEGIN
    -- An exam that is starting (FOR SHARE on the same row) sees all of a change or none of it.
    PERFORM 1 FROM public.mock_tests WHERE id IN (NEW.test_id, OLD.test_id) ORDER BY id FOR NO KEY UPDATE;

    IF NEW.status = 'archived' THEN
        NEW.order_num := NULL;
    ELSIF NEW.order_num IS NULL AND NEW.test_id IS NOT NULL THEN
        SELECT coalesce(max(order_num), 0) + 1 INTO NEW.order_num FROM public.questions WHERE test_id = NEW.test_id;
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF NEW.test_id IS DISTINCT FROM OLD.test_id
           AND EXISTS (SELECT 1 FROM public.question_versions v WHERE v.question_id = OLD.id) THEN
            RAISE EXCEPTION 'A question that students have been given cannot move to another test';
        END IF;
        IF NEW.question_type IS DISTINCT FROM OLD.question_type
           AND (NEW.key_type IS NOT DISTINCT FROM OLD.key_type OR NEW.key_type IS DISTINCT FROM NEW.question_type) THEN
            -- The type changed, but the writer did not say that the key is for the new type.
            NEW.correct_option_index := NULL;
            NEW.correct_answer_text := NULL;
        END IF;
        IF NEW.question_type IS DISTINCT FROM OLD.question_type AND NEW.question_type <> 'numeric' THEN
            NEW.answer_tolerance := NULL;
        END IF;
        v_key_touched := (NEW.question_type, NEW.options, NEW.correct_option_index, NEW.correct_answer_text, NEW.answer_tolerance)
                         IS DISTINCT FROM (OLD.question_type, OLD.options, OLD.correct_option_index, OLD.correct_answer_text, OLD.answer_tolerance);
    END IF;

    IF v_key_touched THEN
        -- One key per question: an index for single choice, text for everything else.
        IF v_choice THEN
            v_index := public.question_correct_index(NEW);
            IF NEW.correct_option_index IS NULL AND v_index IS NOT NULL THEN NEW.correct_option_index := v_index; END IF;
            IF NEW.correct_option_index IS NOT NULL THEN NEW.correct_answer_text := NULL; END IF;
        ELSE
            NEW.correct_option_index := NULL;
        END IF;
        NEW.key_type := NEW.question_type;
    ELSIF TG_OP = 'UPDATE' THEN
        NEW.key_type := OLD.key_type;
    END IF;

    -- Students only get questions that can be graded. (A row that is already wrong may still
    -- get another topic; it does not count as usable, see exam_question_set.)
    IF NEW.status IN ('approved', 'published')
       AND (v_key_touched OR TG_OP = 'INSERT' OR OLD.status NOT IN ('approved', 'published')) THEN
        v_problem := public.question_key_problem(NEW);
        IF v_problem IS NOT NULL THEN
            RAISE EXCEPTION 'Question cannot be approved: answer key is not usable (%)', v_problem USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.exam_question_set(
    p_test_id uuid, OUT question_ids uuid[], OUT held_back integer, OUT declared integer, OUT ready boolean, OUT problem text
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    t public.mock_tests%ROWTYPE;
    v_n integer;
    v_orders integer[];
    v_subjects text[];
BEGIN
    SELECT * INTO t FROM public.mock_tests WHERE id = p_test_id;
    SELECT coalesce(array_agg(q.id ORDER BY q.order_num) FILTER (WHERE u.ok), '{}'),
           array_agg(q.order_num ORDER BY q.order_num) FILTER (WHERE u.ok),
           (count(*) FILTER (WHERE NOT u.ok))::integer
    INTO question_ids, v_orders, held_back
    FROM public.questions q
    CROSS JOIN LATERAL (SELECT q.status IN ('approved', 'published') AND public.question_key_problem(q) IS NULL AS ok) u
    WHERE q.test_id = p_test_id AND q.status <> 'archived';
    v_n := cardinality(question_ids);
    declared := nullif(t.question_count, 0);

    IF v_n = 0 THEN problem := 'empty';
    ELSIF t.exam_system = 'dtm' THEN
        -- Points depend on the position, so the numbers must be exactly 1..N.
        v_subjects := ARRAY(SELECT lower(btrim(x)) FROM unnest(string_to_array(coalesce(t.subject, ''), '|')) x WHERE btrim(x) <> '');
        IF declared IS NULL THEN problem := 'no_declared_count';
        ELSIF v_n <> declared THEN problem := 'count';
        ELSIF v_orders <> ARRAY(SELECT generate_series(1, declared)) THEN problem := 'order';
        ELSIF declared > 90 OR (declared = 90 AND (cardinality(v_subjects) <> 2 OR v_subjects[1] = v_subjects[2])) THEN problem := 'sections';
        END IF;
    ELSIF declared IS NULL THEN
        IF held_back > 0 THEN problem := 'unapproved'; END IF;
    ELSIF v_n < declared THEN problem := 'count';
    END IF;
    ready := problem IS NULL;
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

CREATE OR REPLACE FUNCTION public.exam_session_paper(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
    SELECT jsonb_build_object(
        'captured', p.captured, 'capturedAt', p.captured_at, 'title', p.title, 'subject', p.subject,
        'examSystem', p.exam_system, 'scoringConfig', p.scoring_config, 'declaredCount', p.declared_count, 'pdfRef', p.pdf_ref,
        'questions', (SELECT jsonb_agg(v.content || jsonb_build_object('points', p.points[i.n]) ORDER BY i.n)
                      FROM unnest(p.version_ids) WITH ORDINALITY AS i(id, n) JOIN public.question_versions v ON v.id = i.id))
    INTO v FROM public.exam_papers p WHERE p.session_id = p_session_id;
    IF v IS NOT NULL THEN RETURN v; END IF;
    -- Practice and custom tests: the versions their questions were drawn with.
    SELECT jsonb_build_object('captured', 'start', 'examSystem', NULL, 'scoringConfig', '{}'::jsonb,
                              'questions', jsonb_agg(v2.content ORDER BY sq.created_at, sq.id))
    INTO v
    FROM public.session_questions sq LEFT JOIN public.question_versions v2 ON v2.id = sq.version_id
    WHERE sq.session_id = p_session_id
    HAVING count(*) > 0 AND count(*) = count(sq.version_id);
    RETURN v;
END;
$$;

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
    p_grace_seconds integer DEFAULT 60,
    p_answers_seen text DEFAULT NULL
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
    -- save_exam_answers takes the same row lock, so nothing can be saved after this check.
    IF p_answers_seen IS NOT NULL AND p_answers_seen IS DISTINCT FROM
       (SELECT count(*) || ':' || coalesce(sum(a.client_seq), 0) FROM public.exam_session_answers a WHERE a.session_id = s.id) THEN
        RAISE EXCEPTION 'Answers changed during grading';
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

CREATE OR REPLACE FUNCTION public.get_question_metadata(p_test_ids uuid[])
RETURNS TABLE (id uuid, test_id uuid, topic text, subtopic text, difficulty text, question_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT q.id, q.test_id, q.topic, q.subtopic, q.difficulty, q.question_type
    FROM public.questions q
    WHERE q.test_id = ANY (p_test_ids) AND q.status IN ('approved', 'published')
      AND public.can_access_test(q.test_id)
      -- SEC-01b: ids/topics of a scheduled mock are not listed before it opens or while it
      -- is live. (A test the caller is sitting is not hidden: they see it in the exam, and
      -- practice admission and check_practice_answer seal its keys.)
      AND NOT public.test_schedule_sealed_for(auth.uid(), q.test_id);
$$;

DROP FUNCTION IF EXISTS public.keep_content_state(), public.question_problem(public.questions, boolean),
    public.question_content_problem(public.questions, boolean), public.option_text(text), public.multipart_parts(text),
    public.ambiguous_answer_key(text), public.written_answer_parts(text), public.answer_numbers(text),
    public.answer_readings(text), public.answer_run(text, boolean);
ALTER TABLE public.test_sessions DROP COLUMN IF EXISTS content_state;

COMMIT;
