-- ==============================================================================
-- 012 — Exam content integrity (P0.1)
-- ==============================================================================
--   1. Answer keys: one rule for which option is correct, stale keys cleared when the
--      question type changes, and no approval of a question whose key cannot be graded.
--   2. Question order: every active question of a test has its own number (1, 2, 3 ...).
--      New status 'archived' for questions that leave a test but have a history.
--   3. Immutable exam papers: what a session was given (text, options, keys, order, points,
--      scoring rules) is stored when it starts, and grading and review read only that.
--   4. Complete exams only. A DTM test needs exactly its declared number of usable
--      questions, numbered 1..N; a 90-question one also needs two different main subjects.
--   5. Finalising refuses when answers were saved after they were read for grading, and a
--      new exam cannot displace an expired one that still has ungraded answers.
--   6. Students' answers cannot be deleted by deleting a question, a test or a session.
--
-- Data written to existing rows:
--   - questions.order_num, only in tests that have a missing, repeated or non-positive
--     number. They are renumbered 1..n in the order students get today, so no question
--     changes position.
--   - A paper is stored for exams in progress, marked captured = 'in_progress': it is what
--     the questions say now, not a claim about what they said when the exam started.
-- Finished sessions get no paper: their original content was never stored, and it is not
-- invented here. No question is approved, no declared count, key, answer or score changes.
--
-- Deploy order: apply this migration BEFORE the API/web version that uses it.
-- Check first: docs/redesign/tools/preflight_012.sql (read-only)
-- Rollback: docs/redesign/prod-backup/rollback_012.sql
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Answer keys
-- ------------------------------------------------------------------------------
-- The question type the stored key was set for. A writer that changes question_type must
-- send key_type = the new type together with the new key; see questions_before_write.
ALTER TABLE public.questions ADD COLUMN IF NOT EXISTS key_type text;
COMMENT ON COLUMN public.questions.key_type IS
    'question_type the answer key was set for. Must be sent with a type change (migration 012).';

-- Options as a JSON array; some older rows hold the array as a JSON string.
CREATE OR REPLACE FUNCTION public.question_options(p_options jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v jsonb := p_options;
BEGIN
    IF jsonb_typeof(v) = 'string' THEN
        BEGIN v := (v #>> '{}')::jsonb; EXCEPTION WHEN OTHERS THEN RETURN NULL; END;
    END IF;
    RETURN CASE WHEN jsonb_typeof(v) = 'array' THEN v END;
END;
$$;

-- The correct option of a single-choice question. The marked index decides. A question
-- that has only the text of the answer uses the one option with that text. NULL: no key.
-- Same rule as correctOptionIndex in shared/questionKey.js.
CREATE OR REPLACE FUNCTION public.question_correct_index(q public.questions)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE
        WHEN o.opts IS NULL THEN NULL
        WHEN q.correct_option_index IS NOT NULL THEN
            CASE WHEN q.correct_option_index BETWEEN 0 AND jsonb_array_length(o.opts) - 1 THEN q.correct_option_index END
        WHEN btrim(coalesce(q.correct_answer_text, '')) <> '' THEN
            (SELECT CASE WHEN count(*) = 1 THEN min(e.n)::integer - 1 END
             FROM jsonb_array_elements_text(o.opts) WITH ORDINALITY AS e(txt, n)
             WHERE btrim(e.txt) = btrim(q.correct_answer_text))
    END
    FROM (SELECT public.question_options(q.options) AS opts) o
$$;

-- Why a question cannot be graded, or NULL when its key is usable.
-- Same rule as questionKeyProblem in shared/questionKey.js.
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

-- As in 011; single-choice answers now use question_correct_index.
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

-- ------------------------------------------------------------------------------
-- 2. Order, archive, and the rules every write to a question must meet
-- ------------------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
    FOR c IN SELECT con.conname FROM pg_constraint con
             WHERE con.conrelid = 'public.questions'::regclass AND con.contype = 'c'
               AND pg_get_constraintdef(con.oid) LIKE '%pending_review%'
    LOOP
        EXECUTE format('ALTER TABLE public.questions DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;
ALTER TABLE public.questions ADD CONSTRAINT questions_status_check
    CHECK (status IN ('draft', 'pending_review', 'approved', 'published', 'rejected', 'archived'));

-- Tests with a missing, repeated or non-positive number: 1..n in the order used today.
WITH broken AS (
    SELECT test_id FROM public.questions WHERE test_id IS NOT NULL AND status <> 'archived'
    GROUP BY test_id
    HAVING count(*) FILTER (WHERE order_num IS NULL OR order_num < 1) > 0 OR count(DISTINCT order_num) < count(order_num)
), numbered AS (
    SELECT q.id, row_number() OVER (PARTITION BY q.test_id ORDER BY q.order_num NULLS LAST, q.created_at, q.id) AS n
    FROM public.questions q JOIN broken b ON b.test_id = q.test_id WHERE q.status <> 'archived'
)
UPDATE public.questions q SET order_num = n.n FROM numbered n WHERE n.id = q.id AND q.order_num IS DISTINCT FROM n.n;

-- Checked at the end of each statement, so one UPDATE can renumber a whole test.
-- Archived questions have no number and take no place.
ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_test_order_key;
ALTER TABLE public.questions ADD CONSTRAINT questions_test_order_key
    UNIQUE (test_id, order_num) DEFERRABLE INITIALLY IMMEDIATE;
ALTER TABLE public.questions DROP CONSTRAINT IF EXISTS questions_order_check;
ALTER TABLE public.questions ADD CONSTRAINT questions_order_check
    CHECK (test_id IS NULL OR (status = 'archived') = (order_num IS NULL) AND coalesce(order_num, 1) >= 1);

-- One question write at a time, taken before any row is locked: numbers are handed out
-- without collisions, and bulk edits, moves and deletions by several admins cannot deadlock.
-- Only admins write questions, in short statements.
CREATE OR REPLACE FUNCTION public.questions_write_lock() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('public.questions'), 0);
    RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_questions_write_lock ON public.questions;
CREATE TRIGGER trg_questions_write_lock BEFORE INSERT OR UPDATE OR DELETE ON public.questions
    FOR EACH STATEMENT EXECUTE FUNCTION public.questions_write_lock();
-- Deleting a test deletes its questions.
DROP TRIGGER IF EXISTS trg_questions_write_lock ON public.mock_tests;
CREATE TRIGGER trg_questions_write_lock BEFORE DELETE ON public.mock_tests
    FOR EACH STATEMENT EXECUTE FUNCTION public.questions_write_lock();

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

-- Moves a question to a position and closes gaps, in one step. Without a question it only
-- renumbers 1..n. Returns how many questions got another number.
CREATE OR REPLACE FUNCTION public.admin_set_question_order(
    p_test_id uuid, p_question_id uuid DEFAULT NULL, p_position integer DEFAULT NULL
)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_changed integer;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Admin only' USING ERRCODE = 'insufficient_privilege';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('public.questions'), 0); -- as questions_write_lock
    PERFORM 1 FROM public.mock_tests WHERE id = p_test_id FOR NO KEY UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Test not found'; END IF;
    IF p_question_id IS NOT NULL THEN
        IF p_position IS NULL OR p_position < 1 THEN RAISE EXCEPTION 'Invalid position'; END IF;
        IF NOT EXISTS (SELECT 1 FROM public.questions WHERE id = p_question_id AND test_id = p_test_id AND status <> 'archived') THEN
            RAISE EXCEPTION 'Question not found in this test';
        END IF;
    END IF;
    WITH others AS (
        SELECT id, row_number() OVER (ORDER BY order_num) AS n
        FROM public.questions
        WHERE test_id = p_test_id AND status <> 'archived' AND id IS DISTINCT FROM p_question_id
    ), target AS (
        SELECT id, CASE WHEN p_question_id IS NOT NULL AND n >= p_position THEN n + 1 ELSE n END AS n FROM others
        UNION ALL
        SELECT p_question_id, LEAST(p_position, (SELECT count(*) + 1 FROM others)) WHERE p_question_id IS NOT NULL
    )
    UPDATE public.questions q SET order_num = t.n FROM target t WHERE t.id = q.id AND q.order_num IS DISTINCT FROM t.n;
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    RETURN v_changed;
END;
$$;

-- ------------------------------------------------------------------------------
-- 3. Papers
-- ------------------------------------------------------------------------------
-- After rollback_012.sql, papers stored earlier wait in schema exam_history_012: take them back.
DO $$ BEGIN
    IF to_regclass('exam_history_012.question_versions') IS NOT NULL THEN
        ALTER TABLE exam_history_012.question_versions SET SCHEMA public;
        ALTER TABLE exam_history_012.exam_papers SET SCHEMA public;
    END IF;
END $$;

-- One row per different content of a question that students were given. Sessions share them.
CREATE TABLE IF NOT EXISTS public.question_versions (
    id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    question_id   uuid NOT NULL REFERENCES public.questions(id) ON DELETE RESTRICT,
    content       jsonb NOT NULL,
    content_hash  text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now(),
    UNIQUE (question_id, content_hash)
);
COMMENT ON TABLE public.question_versions IS 'Immutable question content, WITH answer keys. Never readable by students.';

CREATE TABLE IF NOT EXISTS public.exam_papers (
    session_id      uuid PRIMARY KEY REFERENCES public.test_sessions(id) ON DELETE CASCADE,
    captured        text NOT NULL CHECK (captured IN ('start', 'in_progress')),
    captured_at     timestamptz NOT NULL DEFAULT now(),
    title           text,
    subject         text,
    exam_system     text NOT NULL,
    scoring_config  jsonb NOT NULL,
    declared_count  integer,
    pdf_ref         text,
    version_ids     bigint[] NOT NULL,
    points          numeric[] NOT NULL,
    CHECK (cardinality(version_ids) > 0 AND cardinality(version_ids) = cardinality(points))
);
COMMENT ON TABLE public.exam_papers IS
    'What an exam session was given, in order. captured = in_progress: stored by migration 012 during the exam, not at its start.';

ALTER TABLE public.session_questions ADD COLUMN IF NOT EXISTS version_id bigint REFERENCES public.question_versions(id) ON DELETE RESTRICT;
DO $$ BEGIN
    IF to_regclass('exam_history_012.session_question_versions') IS NOT NULL THEN
        UPDATE public.session_questions sq SET version_id = h.version_id
        FROM exam_history_012.session_question_versions h WHERE h.id = sq.id AND sq.version_id IS NULL;
        DROP SCHEMA exam_history_012 CASCADE;
    END IF;
END $$;
COMMENT ON COLUMN public.session_questions.version_id IS 'Content given to the student. NULL: drawn before migration 012, original content unknown.';

ALTER TABLE public.question_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_versions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.exam_papers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_papers FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.question_versions, public.exam_papers FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.question_versions, public.exam_papers TO authenticated, service_role;
DROP POLICY IF EXISTS "Admins read question versions" ON public.question_versions;
CREATE POLICY "Admins read question versions" ON public.question_versions FOR SELECT TO authenticated USING (public.is_admin());
DROP POLICY IF EXISTS "Admins read exam papers" ON public.exam_papers;
CREATE POLICY "Admins read exam papers" ON public.exam_papers FOR SELECT TO authenticated USING (public.is_admin());

-- What is kept of a question: everything except workflow fields and timestamps.
CREATE OR REPLACE FUNCTION public.question_content(q public.questions)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = public AS $$
    SELECT to_jsonb(q) - ARRAY['status', 'key_type', 'created_at', 'updated_at']
$$;

-- Points of a question by its place. Same rule as questionPoints in lib/scoring.js.
CREATE OR REPLACE FUNCTION public.exam_question_points(p_exam_system text, p_position integer, p_points numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE WHEN p_exam_system = 'dtm' THEN CASE WHEN p_position <= 30 THEN 1.1 WHEN p_position <= 60 THEN 3.1 ELSE 2.1 END
                WHEN p_points IS NULL OR p_points::text IN ('NaN', 'Infinity', '-Infinity') THEN 1
                ELSE p_points END
$$;

-- Stores the current content of these questions; returns the version ids in the same order.
CREATE OR REPLACE FUNCTION public.store_question_versions(p_ids uuid[])
RETURNS bigint[] LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_content jsonb[];
    v_out bigint[];
BEGIN
    SELECT array_agg(public.question_content(q) ORDER BY i.n) INTO v_content
    FROM unnest(p_ids) WITH ORDINALITY AS i(id, n) JOIN public.questions q ON q.id = i.id;
    IF coalesce(cardinality(v_content), 0) <> cardinality(p_ids) THEN
        RAISE EXCEPTION 'Question not found';
    END IF;
    INSERT INTO public.question_versions (question_id, content, content_hash)
    SELECT (c->>'id')::uuid, c, encode(sha256(convert_to(c::text, 'UTF8')), 'hex')
    FROM unnest(v_content) AS c ORDER BY 1
    ON CONFLICT (question_id, content_hash) DO NOTHING;
    SELECT array_agg(v.id ORDER BY i.n) INTO v_out
    FROM unnest(v_content) WITH ORDINALITY AS i(c, n)
    JOIN public.question_versions v ON v.question_id = (i.c->>'id')::uuid
     AND v.content_hash = encode(sha256(convert_to(i.c::text, 'UTF8')), 'hex');
    IF coalesce(cardinality(v_out), 0) <> cardinality(p_ids) THEN
        RAISE EXCEPTION 'Question content could not be stored';
    END IF;
    RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION public.store_exam_paper(p_session_id uuid, p_captured text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.test_sessions%ROWTYPE;
    t public.mock_tests%ROWTYPE;
    v_versions bigint[];
BEGIN
    SELECT * INTO STRICT s FROM public.test_sessions WHERE id = p_session_id;
    SELECT * INTO STRICT t FROM public.mock_tests WHERE id = s.test_id;
    v_versions := public.store_question_versions(s.question_ids);
    INSERT INTO public.exam_papers (session_id, captured, title, subject, exam_system, scoring_config, declared_count, pdf_ref, version_ids, points)
    SELECT s.id, p_captured, t.title, t.subject, t.exam_system, t.scoring_config, t.question_count, t.pdf_url, v_versions,
           (SELECT array_agg(public.exam_question_points(t.exam_system, i.n::integer, (v.content->>'points')::numeric) ORDER BY i.n)
            FROM unnest(v_versions) WITH ORDINALITY AS i(id, n) JOIN public.question_versions v ON v.id = i.id);
END;
$$;

-- The paper of a session WITH answer keys (API only), or NULL when none was stored.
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

CREATE OR REPLACE FUNCTION public.session_question_version() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.version_id := (public.store_question_versions(ARRAY[NEW.question_id]))[1];
    ELSIF NEW.version_id IS DISTINCT FROM OLD.version_id OR NEW.question_id IS DISTINCT FROM OLD.question_id THEN
        RAISE EXCEPTION 'The content given to a student cannot be changed';
    END IF;
    RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_session_question_version ON public.session_questions;
CREATE TRIGGER trg_session_question_version
    BEFORE INSERT OR UPDATE ON public.session_questions
    FOR EACH ROW EXECUTE FUNCTION public.session_question_version();

-- Versions and papers never change. A paper goes only with its session (account deletion).
CREATE OR REPLACE FUNCTION public.refuse_paper_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_OP = 'DELETE' AND TG_TABLE_NAME = 'exam_papers'
       AND NOT EXISTS (SELECT 1 FROM public.test_sessions WHERE id = OLD.session_id) THEN
        RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Stored exam content cannot be changed';
END;
$$;
DROP TRIGGER IF EXISTS trg_question_versions_immutable ON public.question_versions;
CREATE TRIGGER trg_question_versions_immutable BEFORE UPDATE OR DELETE ON public.question_versions
    FOR EACH ROW EXECUTE FUNCTION public.refuse_paper_change();
DROP TRIGGER IF EXISTS trg_exam_papers_immutable ON public.exam_papers;
CREATE TRIGGER trg_exam_papers_immutable BEFORE UPDATE OR DELETE ON public.exam_papers
    FOR EACH ROW EXECUTE FUNCTION public.refuse_paper_change();
DROP TRIGGER IF EXISTS trg_question_versions_no_truncate ON public.question_versions;
CREATE TRIGGER trg_question_versions_no_truncate BEFORE TRUNCATE ON public.question_versions
    FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_paper_change();
DROP TRIGGER IF EXISTS trg_exam_papers_no_truncate ON public.exam_papers;
CREATE TRIGGER trg_exam_papers_no_truncate BEFORE TRUNCATE ON public.exam_papers
    FOR EACH STATEMENT EXECUTE FUNCTION public.refuse_paper_change();

DROP TRIGGER IF EXISTS trg_questions_before_write ON public.questions;
CREATE TRIGGER trg_questions_before_write
    BEFORE INSERT OR UPDATE ON public.questions
    FOR EACH ROW EXECUTE FUNCTION public.questions_before_write();

-- Exams in progress: keep what they show now, and say so.
SELECT public.store_exam_paper(s.id, 'in_progress')
FROM public.test_sessions s
WHERE s.status = 'in_progress' AND s.session_type = 'exam' AND cardinality(s.question_ids) > 0
  AND NOT EXISTS (SELECT 1 FROM public.exam_papers p WHERE p.session_id = s.id);

-- As in 008, from the stored versions.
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
    SELECT c.id, c.test_id, c.order_num, c.text, c.image_url, c.options,
           c.points, c.topic, c.subtopic, c.difficulty, q.status, c.question_type
    FROM public.session_questions sq
    JOIN public.questions q ON q.id = sq.question_id
    LEFT JOIN public.question_versions v ON v.id = sq.version_id
    CROSS JOIN LATERAL jsonb_populate_record(NULL::public.questions, coalesce(v.content, to_jsonb(q))) c
    WHERE sq.session_id = p_session_id
    ORDER BY sq.created_at, sq.id;
END;
$$;

-- As in 009, from the stored version.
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

-- ------------------------------------------------------------------------------
-- 4. Complete exams only
-- ------------------------------------------------------------------------------
-- problem: NULL (ready), 'empty', 'count', 'order', 'sections', 'no_declared_count' or
-- 'unapproved'. Same rule as examProblem in shared/examQuestions.js.
--   question_ids  usable questions (approved, key can be graded), in order
--   held_back     active questions that are not usable
DROP FUNCTION IF EXISTS public.exam_question_set(uuid);
CREATE FUNCTION public.exam_question_set(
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

-- As in 011, plus: complete exams only, the stored paper, one start at a time per student,
-- and an expired exam with ungraded answers is not thrown away.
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

    -- A double click or two tabs: the second start finds the session of the first.
    PERFORM pg_advisory_xact_lock(hashtextextended('exam_start:' || auth.uid()::text, 0));

    -- FOR SHARE: the test and its questions do not change until the paper is stored.
    SELECT * INTO v_test FROM public.mock_tests WHERE id = p_test_id FOR SHARE;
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

    -- Checked before any other session of this user is abandoned. Admins included.
    SELECT * INTO v_set FROM public.exam_question_set(p_test_id);
    IF NOT v_set.ready THEN
        RAISE EXCEPTION 'Test is not ready' USING DETAIL = v_set.problem;
    END IF;

    -- The API grades expired exams before it calls this. If that failed, their answers must
    -- not be lost by abandoning the session here.
    IF EXISTS (SELECT 1 FROM public.test_sessions s
               WHERE s.user_id = auth.uid() AND s.status = 'in_progress' AND s.session_type = 'exam'
                 AND public.exam_session_deadline(s) <= now()
                 AND EXISTS (SELECT 1 FROM public.exam_session_answers a WHERE a.session_id = s.id)) THEN
        RAISE EXCEPTION 'Previous exam is still being graded';
    END IF;

    UPDATE public.test_sessions SET status = 'abandoned'
    WHERE user_id = auth.uid() AND status = 'in_progress' AND session_type = 'exam';

    INSERT INTO public.test_sessions (user_id, test_id, status, session_type, started_at, expires_at, question_ids)
    VALUES (auth.uid(), p_test_id, 'in_progress', 'exam', now(), now() + (v_test.duration_minutes || ' minutes')::interval,
            v_set.question_ids)
    RETURNING id INTO v_new_id;
    PERFORM public.store_exam_paper(v_new_id, 'start');

    RETURN v_new_id;
END;
$$;

-- ------------------------------------------------------------------------------
-- 5. Finalising: as in 009, plus p_answers_seen
-- ------------------------------------------------------------------------------
-- p_answers_seen is '<rows>:<sum of client_seq>' of the saved answers the API graded. Every
-- accepted autosave changes it. If it differs, an answer arrived in between and the API
-- reads and grades again. NULL (an older API) skips the check.
DROP FUNCTION IF EXISTS public.finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer);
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

-- ------------------------------------------------------------------------------
-- 6. History cannot be deleted
-- ------------------------------------------------------------------------------
-- Deleting a question or test that students used is refused (archive or hide it instead).
-- Deleting an account still removes that person's own rows.
DO $$
DECLARE r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('attempts', 'question_id', 'questions'), ('attempts', 'test_id', 'mock_tests'),
        ('test_sessions', 'test_id', 'mock_tests'), ('session_questions', 'question_id', 'questions'),
        ('exam_session_answers', 'question_id', 'questions'), ('free_essay_gradings', 'question_id', 'questions')
    ) AS x(tbl, col, ref) LOOP
        EXECUTE (SELECT coalesce(string_agg(format('ALTER TABLE public.%I DROP CONSTRAINT %I;', r.tbl, c.conname), ' '), 'SELECT 1')
                 FROM pg_constraint c
                 JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
                 WHERE c.contype = 'f' AND c.conrelid = format('public.%I', r.tbl)::regclass AND a.attname = r.col);
        EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE RESTRICT',
                       r.tbl, r.tbl || '_' || r.col || '_fkey', r.col, r.ref);
    END LOOP;
END $$;
CREATE INDEX IF NOT EXISTS idx_attempts_question_id ON public.attempts (question_id);
CREATE INDEX IF NOT EXISTS idx_session_questions_question_id ON public.session_questions (question_id);
CREATE INDEX IF NOT EXISTS idx_exam_session_answers_question_id ON public.exam_session_answers (question_id);

CREATE OR REPLACE FUNCTION public.protect_exam_history() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF TG_TABLE_NAME = 'session_questions' THEN
        IF NOT EXISTS (SELECT 1 FROM public.test_sessions WHERE id = OLD.session_id) THEN RETURN OLD; END IF;
    ELSIF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = OLD.user_id) THEN
        RETURN OLD;                                   -- the account is being deleted
    ELSIF TG_TABLE_NAME = 'test_sessions' THEN        -- a session that never held anything
        IF NOT EXISTS (SELECT 1 FROM public.attempts WHERE session_id = OLD.id)
           AND NOT EXISTS (SELECT 1 FROM public.exam_session_answers WHERE session_id = OLD.id)
           AND NOT EXISTS (SELECT 1 FROM public.session_questions WHERE session_id = OLD.id)
           AND NOT EXISTS (SELECT 1 FROM public.exam_papers WHERE session_id = OLD.id)
           AND OLD.status = 'in_progress' THEN
            RETURN OLD;
        END IF;
    END IF;
    RAISE EXCEPTION 'Student results cannot be deleted' USING ERRCODE = 'restrict_violation';
END;
$$;
DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['attempts', 'test_sessions', 'exam_session_answers', 'session_questions'] LOOP
        EXECUTE format('DROP TRIGGER IF EXISTS trg_protect_exam_history ON public.%I', t);
        EXECUTE format('CREATE TRIGGER trg_protect_exam_history BEFORE DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.protect_exam_history()', t);
    END LOOP;
END $$;

-- ------------------------------------------------------------------------------
-- 7. Owners and privileges
-- ------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'question_options(jsonb)', 'question_correct_index(public.questions)', 'question_key_problem(public.questions)',
        'practice_answer_is_correct(public.questions, text)', 'questions_before_write()', 'questions_write_lock()',
        'admin_set_question_order(uuid, uuid, integer)', 'question_content(public.questions)',
        'exam_question_points(text, integer, numeric)', 'store_question_versions(uuid[])', 'store_exam_paper(uuid, text)',
        'exam_session_paper(uuid)', 'session_question_version()', 'refuse_paper_change()', 'get_practice_questions(uuid)',
        'check_practice_answer(uuid, uuid, text)', 'exam_question_set(uuid)', 'create_exam_session(uuid)',
        'finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer, text)',
        'protect_exam_history()'
    ] LOOP
        EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    END LOOP;
    FOREACH f IN ARRAY ARRAY['exam_session_paper(uuid)', 'exam_question_set(uuid)',
        'finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer, text)'] LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
    END LOOP;
    FOREACH f IN ARRAY ARRAY['admin_set_question_order(uuid, uuid, integer)', 'get_practice_questions(uuid)',
        'check_practice_answer(uuid, uuid, text)', 'create_exam_session(uuid)'] LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
    END LOOP;
END $$;

COMMIT;
