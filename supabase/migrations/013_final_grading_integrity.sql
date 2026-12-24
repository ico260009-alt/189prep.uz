-- ==============================================================================
-- 013 — Final grading integrity (P0.2)
-- ==============================================================================
--   1. Numbers: one rule for decimal commas and digit groups, the same in SQL and JavaScript
--      (shared/writtenAnswer.js). A key that can be read in two ways ("1,250") is not usable
--      until an admin rewrites it.
--   2. Numeric answers: |answer - key| <= tolerance, exactly. Two-part answers in practice.
--   3. Content: a question with a blank or repeated option, or without text, cannot be
--      approved and does not count for an exam. PDF answer sheets, image questions and
--      matching keep their own rules.
--   4. test_sessions.content_state says whether a session must be graded from its stored
--      paper. Such a session is never finished without it.
--   5. Practice draws only questions that can be checked there.
--
-- Data written to existing rows: test_sessions.content_state, worked out from the papers
-- that exist (and question_ids, only where a rollback of 011 removed or replaced it). No question,
-- key, status, answer or score changes. Approved questions that do not meet the rules stay
-- approved but do not count as usable: exams that need them do not start until an admin
-- corrects them. Exams already running are not affected.
--
-- Deploy order: after 012, BEFORE the API/web version that uses it. That version refuses to
-- show or grade any exam while content_state is missing.
-- Check first: docs/redesign/tools/preflight_012.sql (read-only)
-- Rollback: docs/redesign/prod-backup/rollback_013.sql
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Answers and keys
-- ------------------------------------------------------------------------------
-- One spelling for equal text: case, apostrophes, minus signs, spaces, superscripts.
-- As in 011, without the decimal comma (see answer_readings).
CREATE OR REPLACE FUNCTION public.written_answer_text(t text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    x text := public.plain_number_text(t);
BEGIN
    -- lower() leaves these alone in a database with the C locale.
    x := translate(x, 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯЎҚҒҲΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюяўқғҳαβγδεζηθικλμνξοπρστυφχψω');
    x := lower(translate(x, U&'\2018\2019\201B\02BB\02BC\02B9\0060\00B4\2032\FF07', ''''''''''''''''''''''));
    x := regexp_replace(x, U&'([\2070\00B9\00B2\00B3\2074-\2079\207A\207B]+)', '^\1', 'g');
    x := translate(x, U&'\2070\00B9\00B2\00B3\2074\2075\2076\2077\2078\2079\207A\207B', '0123456789+-');
    x := regexp_replace(x, '\s*([-+*/^=<>(),;:\[\]{}|≤≥≠])\s*', '\1', 'g');
    RETURN x;
END;
$$;

-- A run of digits, commas and points with a decimal point. p_grouped: how to read "1,250".
CREATE OR REPLACE FUNCTION public.answer_run(p_run text, p_grouped boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE
        WHEN p_run ~ '^[1-9][0-9]{0,2}((,[0-9]{3}){2,}|(,[0-9]{3})+\.[0-9]+)$' THEN replace(p_run, ',', '')
        WHEN p_run ~ '^[0-9]*,[0-9]+$' THEN
            replace(p_run, ',', CASE WHEN p_grouped AND p_run ~ '^[1-9][0-9]{0,2},[0-9]{3}$' THEN '' ELSE '.' END)
        ELSE p_run END
$$;

-- Everything a single answer can mean: one text, or two when it holds an ambiguous number.
-- A comma with a space next to it separates, so it is kept apart (character 1).
-- Same rule as answerReadings in shared/writtenAnswer.js.
CREATE OR REPLACE FUNCTION public.answer_readings(t text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    x text;
    v_decimal text;
    v_grouped text;
BEGIN
    IF t ~ '[(\[{]' THEN RETURN ARRAY[public.written_answer_text(t)]; END IF;
    x := public.written_answer_text(regexp_replace(public.plain_number_text(t), '\s+,\s*|\s*,\s+', ',' || chr(1), 'g'));
    SELECT coalesce(string_agg(public.answer_run(r.m[1], false), '' ORDER BY r.n), ''),
           coalesce(string_agg(public.answer_run(r.m[1], true), '' ORDER BY r.n), '')
    INTO v_decimal, v_grouped
    FROM regexp_matches(x, '([0-9.,]+|[^0-9.,]+)', 'g') WITH ORDINALITY AS r(m, n);
    RETURN CASE WHEN v_decimal = v_grouped THEN ARRAY[v_decimal] ELSE ARRAY[v_decimal, v_grouped] END;
END;
$$;

-- The values a numeric answer or key can have; empty when it is not a number.
-- Same rule as numberValues in shared/questionKey.js.
CREATE OR REPLACE FUNCTION public.answer_numbers(t text)
RETURNS numeric[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT coalesce(array_agg(CASE WHEN r ~ '^[-+]?([0-9]+([.,][0-9]*)?|[.,][0-9]+)(e[-+]?[0-9]{1,3})?$'
                                   THEN replace(r, ',', '.')::numeric END)
                    FILTER (WHERE r ~ '^[-+]?([0-9]+([.,][0-9]*)?|[.,][0-9]+)(e[-+]?[0-9]{1,3})?$'), '{}')
    FROM unnest(public.answer_readings(t)) AS r
$$;

-- True when two single answers mean the same: equal text, or equal value where at most one
-- of them is a fraction ("0,5" = "1/2", but "50/100" is not "1/2").
CREATE OR REPLACE FUNCTION public.same_written_answer(p_key text, p_answer text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    k text; a text; x text;
    n numeric[]; d numeric[];
BEGIN
    k := public.written_answer_text(p_key);
    a := public.written_answer_text(p_answer);
    IF k = '' OR a = '' THEN RETURN false; END IF;
    IF k = a THEN RETURN true; END IF;
    FOREACH k IN ARRAY public.answer_readings(p_key) LOOP
        FOREACH a IN ARRAY public.answer_readings(p_answer) LOOP
            IF k = a THEN RETURN true; END IF;
            CONTINUE WHEN position('/' in k) > 0 AND position('/' in a) > 0;
            n := '{}'; d := '{}';
            FOREACH x IN ARRAY ARRAY[k, a] LOOP
                IF length(x) > 40 THEN
                    NULL;
                ELSIF x ~ '^[-+]?([0-9]+(\.[0-9]*)?|\.[0-9]+)$' THEN
                    n := n || x::numeric; d := d || 1::numeric;
                ELSIF x ~ '^[-+]?[0-9]+/[0-9]+$' AND split_part(x, '/', 2)::numeric <> 0 THEN
                    n := n || split_part(x, '/', 1)::numeric; d := d || split_part(x, '/', 2)::numeric;
                END IF;
            END LOOP;
            CONTINUE WHEN cardinality(n) < 2;
            CONTINUE WHEN position('/' in a) > 0 AND gcd(n[2], d[2]) <> 1;
            IF n[1] * d[2] = n[2] * d[1] THEN RETURN true; END IF;
        END LOOP;
    END LOOP;
    RETURN false;
END;
$$;

-- A key cut at its separating commas: not inside brackets, not between two digits.
CREATE OR REPLACE FUNCTION public.written_answer_parts(p_key text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    k text := btrim(coalesce(p_key, ''));
    parts text[] := '{}';
    cur text := ''; ch text; depth integer := 0; i integer;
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
    -- Every kind of space at the ends, as trim() in JavaScript.
    RETURN ARRAY(SELECT c FROM unnest(parts) WITH ORDINALITY AS u(p, n),
                 LATERAL regexp_replace(p, U&'^[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+|[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]+$', '', 'g') AS c
                 WHERE c <> '' ORDER BY n);
END;
$$;

-- The accepted answers listed in a key. "100,200,300" can be a list or a number: both.
CREATE OR REPLACE FUNCTION public.written_answer_options(p_key text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    res text[] := '{}'; p text; v_grouped boolean;
BEGIN
    FOREACH p IN ARRAY public.written_answer_parts(p_key) LOOP
        v_grouped := p ~ '^[-+]?[1-9][0-9]{0,2}(,[0-9]{3}){2,}$';
        IF p ~ '^[-+]?[0-9./]+(,[-+]?[0-9./]+){2,}$' AND NOT (v_grouped AND p ~ ',0[0-9]{2}(,|$)') THEN
            res := res || string_to_array(p, ',');
            IF v_grouped THEN res := res || p; END IF;
        ELSE
            res := res || p;
        END IF;
    END LOOP;
    RETURN res;
END;
$$;

-- Can the key be read in two ways? Then a person has to say which one is meant.
CREATE OR REPLACE FUNCTION public.ambiguous_answer_key(p_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT coalesce(bool_or(
        (p ~ '^[-+]?[1-9][0-9]{0,2}(,[0-9]{3}){2,}$' AND p !~ ',0[0-9]{2}(,|$)')
        OR (p !~ '^[-+]?[0-9./]+(,[-+]?[0-9./]+){2,}$' AND cardinality(public.answer_readings(p)) > 1)), false)
    FROM unnest(public.written_answer_parts(p_key)) AS p
$$;

-- The two parts of a multipart answer or key. 0 is an answer; only a missing, null or blank
-- part is empty. Same rule as multipartParts in shared/questionKey.js.
CREATE OR REPLACE FUNCTION public.multipart_parts(t text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
    BEGIN v := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN ARRAY['', '']; END;
    IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN ARRAY['', '']; END IF;
    RETURN ARRAY(SELECT CASE WHEN jsonb_typeof(v->p) IN ('string', 'number') THEN btrim(v->>p) ELSE '' END
                 FROM unnest(ARRAY['a', 'b']) WITH ORDINALITY AS u(p, n) ORDER BY n);
END;
$$;

-- As in 012, with the rules above. Same rule as questionKeyProblem.
CREATE OR REPLACE FUNCTION public.question_key_problem(q public.questions)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_n integer := coalesce(jsonb_array_length(public.question_options(q.options)), 0);
    v_key text := coalesce(q.correct_answer_text, '');
    v_parts text[];
BEGIN
    IF q.question_type IN ('mcq', 'matching', 'true_false') THEN
        IF q.question_type = 'true_false' AND v_n <> 2 THEN RETURN 'options'; END IF;
        IF public.question_correct_index(q) IS NULL THEN RETURN 'no_key'; END IF;
    ELSIF q.question_type = 'numeric' THEN
        v_n := cardinality(public.answer_numbers(v_key));
        IF v_n <> 1 THEN RETURN CASE WHEN v_n = 0 THEN 'no_key' ELSE 'ambiguous_key' END; END IF;
        IF q.answer_tolerance < 0 OR q.answer_tolerance::text IN ('NaN', 'Infinity', '-Infinity') THEN RETURN 'tolerance'; END IF;
    ELSIF q.question_type = 'multi_select' THEN
        v_key := regexp_replace(v_key, '[\[\]\s]', '', 'g');
        IF v_key !~ '^\d{1,3}(,\d{1,3})*$' THEN RETURN 'no_key'; END IF;
        IF EXISTS (SELECT 1 FROM unnest(string_to_array(v_key, ',')) x WHERE x::integer >= v_n) THEN RETURN 'key_range'; END IF;
    ELSIF q.question_type = 'written' THEN
        IF cardinality(public.written_answer_options(v_key)) = 0 THEN RETURN 'no_key'; END IF;
        IF public.ambiguous_answer_key(v_key) THEN RETURN 'ambiguous_key'; END IF;
    ELSIF q.question_type = 'multipart_ab' THEN
        v_parts := public.multipart_parts(v_key);
        IF v_parts[1] = '' OR v_parts[2] = '' THEN RETURN 'no_key'; END IF;
        IF cardinality(public.answer_readings(v_parts[1])) > 1 OR cardinality(public.answer_readings(v_parts[2])) > 1 THEN RETURN 'ambiguous_key'; END IF;
    END IF;
    RETURN NULL;
END;
$$;

-- An option as a student sees it, for "is it blank" and "are two the same". Careful with
-- mathematics: see optionText in shared/questionKey.js, which has the same rule.
CREATE OR REPLACE FUNCTION public.option_text(t text)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $fn$
DECLARE x text := public.plain_number_text(t);
BEGIN
    IF x ~ '^\$[^$]*\$$' THEN x := substr(x, 2, length(x) - 2);
    ELSIF x ~ '^\\\(([^\\]|\\[^()])*\\\)$' THEN x := substr(x, 3, length(x) - 4);
    END IF;
    x := public.plain_number_text(x);
    IF x ~ '^[-+]?[0-9]+,[0-9]+$' AND x !~ '^[-+]?[1-9][0-9]{0,2},[0-9]{3}$' THEN x := replace(x, ',', '.'); END IF;
    RETURN x;
END;
$fn$;

-- Why a question cannot be shown to a student as it is, or NULL: 'no_text', 'options',
-- 'empty_correct', 'empty_option', 'duplicate_options'. p_pdf: the exam has a PDF paper, the
-- student sees only letters next to it. Same rule as questionContentProblem.
CREATE OR REPLACE FUNCTION public.question_content_problem(q public.questions, p_pdf boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_image boolean := btrim(coalesce(q.image_url, '')) <> '';
    v_options jsonb := public.question_options(q.options);
    v_texts text[];
    v_blank integer;
    v_key text;
BEGIN
    IF NOT p_pdf AND NOT v_image
       AND public.plain_number_text(regexp_replace(coalesce(q.text, ''), '</?(p|br|div|span)( [^>]*)?/?>|&nbsp;', ' ', 'gi')) = '' THEN
        RETURN 'no_text';
    END IF;
    IF q.question_type NOT IN ('mcq', 'matching', 'true_false', 'multi_select') THEN RETURN NULL; END IF;
    IF coalesce(jsonb_array_length(v_options), 0) < 2
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_options) o WHERE jsonb_typeof(o) IN ('object', 'array')) THEN
        RETURN 'options';
    END IF;
    IF p_pdf THEN RETURN NULL; END IF;
    SELECT array_agg(public.option_text(o) ORDER BY n), count(*) FILTER (WHERE public.option_text(o) = '')
    INTO v_texts, v_blank FROM jsonb_array_elements_text(v_options) WITH ORDINALITY AS e(o, n);
    IF v_blank > 0 AND q.question_type <> 'matching' AND NOT (v_image AND v_blank = cardinality(v_texts)) THEN
        v_key := CASE WHEN q.question_type = 'multi_select' THEN regexp_replace(coalesce(q.correct_answer_text, ''), '[\[\]\s]', '', 'g')
                      ELSE public.question_correct_index(q)::text END;
        IF v_key ~ '^[0-9]{1,3}(,[0-9]{1,3})*$'
           AND EXISTS (SELECT 1 FROM unnest(string_to_array(v_key, ',')) i WHERE v_texts[i::integer + 1] = '') THEN
            RETURN 'empty_correct';
        END IF;
        RETURN 'empty_option';
    END IF;
    IF (SELECT count(x) > count(DISTINCT x) FROM unnest(v_texts) x WHERE x <> '') THEN RETURN 'duplicate_options'; END IF;
    RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.question_problem(q public.questions, p_pdf boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT coalesce(public.question_key_problem(q), public.question_content_problem(q, p_pdf))
$$;

-- As in 012; numbers and two-part answers by the rules above.
-- Same result as gradeQuestion(...).isCorrect in lib/scoring.js.
CREATE OR REPLACE FUNCTION public.practice_answer_is_correct(q public.questions, p_answer text)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_answer text := btrim(coalesce(p_answer, ''));
    v_tolerance numeric;
    v_parts text[];
    v_key_parts text[];
    v_given int[];
    v_expected int[];
BEGIN
    IF v_answer = '' THEN
        RETURN false;
    END IF;
    IF q.question_type = 'written' THEN
        RETURN public.written_answer_matches(q.correct_answer_text, v_answer);
    ELSIF q.question_type = 'numeric' THEN
        v_tolerance := CASE WHEN q.answer_tolerance > 0 AND q.answer_tolerance::text NOT IN ('NaN', 'Infinity') THEN q.answer_tolerance ELSE 0 END;
        RETURN EXISTS (SELECT 1 FROM unnest(public.answer_numbers(v_answer)) a, unnest(public.answer_numbers(q.correct_answer_text)) k
                       WHERE abs(a - k) <= v_tolerance);
    ELSIF q.question_type = 'multipart_ab' THEN
        -- Practice has no half points: right when both parts are.
        v_parts := public.multipart_parts(v_answer);
        v_key_parts := public.multipart_parts(q.correct_answer_text);
        RETURN public.same_written_answer(v_key_parts[1], v_parts[1]) AND public.same_written_answer(v_key_parts[2], v_parts[2]);
    ELSIF q.question_type = 'essay' THEN
        RETURN false;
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
-- 2. Approval and readiness
-- ------------------------------------------------------------------------------
-- As in 012; approval also needs complete content.
CREATE OR REPLACE FUNCTION public.questions_before_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_problem text;
    v_choice boolean := NEW.question_type IN ('mcq', 'matching', 'true_false');
    v_key_touched boolean := true;
    v_index integer;
    v_content_touched boolean := true;
    v_pdf boolean;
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

    IF TG_OP = 'UPDATE' THEN
        v_content_touched := v_key_touched OR (NEW.text, NEW.image_url, NEW.test_id) IS DISTINCT FROM (OLD.text, OLD.image_url, OLD.test_id);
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

    -- Students only get questions that are complete and can be graded. (A row that is already wrong may still
    -- get another topic; it does not count as usable, see exam_question_set.)
    IF NEW.status IN ('approved', 'published')
       AND (v_content_touched OR OLD.status NOT IN ('approved', 'published')) THEN
        v_problem := public.question_key_problem(NEW);
        IF v_problem IS NOT NULL THEN
            RAISE EXCEPTION 'Question cannot be approved: answer key is not usable (%)', v_problem USING ERRCODE = 'check_violation';
        END IF;
        SELECT btrim(coalesce(t.pdf_url, '')) <> '' INTO v_pdf FROM public.mock_tests t WHERE t.id = NEW.test_id;
        v_problem := public.question_content_problem(NEW, coalesce(v_pdf, false));
        IF v_problem IS NOT NULL THEN
            RAISE EXCEPTION 'Question cannot be approved: content is not complete (%)', v_problem USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

-- As in 012; usable = approved, complete, and with a key that can be graded.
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
    CROSS JOIN LATERAL (SELECT q.status IN ('approved', 'published') AND public.question_problem(q, btrim(coalesce(t.pdf_url, '')) <> '') IS NULL AS ok) u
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

-- ------------------------------------------------------------------------------
-- 3. Practice (as in 008 and 012, for questions that can be checked there)
-- ------------------------------------------------------------------------------
-- An essay may be in a custom test, which is submitted as a whole.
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
      -- Complete and gradable without a PDF next to it.
      AND public.question_problem(q, false) IS NULL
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
      AND q.question_type <> 'essay' -- practice checks at once, which an essay does not allow
      AND public.question_problem(q, false) IS NULL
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

CREATE OR REPLACE FUNCTION public.get_question_metadata(p_test_ids uuid[])
RETURNS TABLE (id uuid, test_id uuid, topic text, subtopic text, difficulty text, question_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT q.id, q.test_id, q.topic, q.subtopic, q.difficulty, q.question_type
    FROM public.questions q
    WHERE q.test_id = ANY (p_test_ids) AND q.status IN ('approved', 'published')
      AND public.can_access_test(q.test_id)
      AND public.question_problem(q, false) IS NULL -- as create_practice_session
      -- SEC-01b: ids/topics of a scheduled mock are not listed before it opens or while it
      -- is live. (A test the caller is sitting is not hidden: they see it in the exam, and
      -- practice admission and check_practice_answer seal its keys.)
      AND NOT public.test_schedule_sealed_for(auth.uid(), q.test_id);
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

-- ------------------------------------------------------------------------------
-- 4. Which sessions must have a stored paper
-- ------------------------------------------------------------------------------
--   stored       given its content by 012 or later: graded and shown only from the paper
--   stored_late  running when 012 was applied: its paper was stored then, not at the start
--   legacy       from before 012, no paper: the questions as they are now are all there is
-- New sessions are 'stored'. The value never changes, so a lost paper, a failed read or a
-- function missing from the API's schema cache cannot make a session look like a legacy one.
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.test_sessions'::regclass AND attname = 'content_state' AND NOT attisdropped) THEN
        ALTER TABLE public.test_sessions ADD COLUMN content_state text NOT NULL DEFAULT 'stored'
            CONSTRAINT test_sessions_content_state_check CHECK (content_state IN ('stored', 'stored_late', 'legacy'));
        UPDATE public.test_sessions s SET content_state = CASE
            WHEN EXISTS (SELECT 1 FROM public.exam_papers p WHERE p.session_id = s.id AND p.captured = 'start') THEN 'stored'
            WHEN EXISTS (SELECT 1 FROM public.exam_papers p WHERE p.session_id = s.id) THEN 'stored_late'
            WHEN EXISTS (SELECT 1 FROM public.session_questions sq WHERE sq.session_id = s.id)
             AND NOT EXISTS (SELECT 1 FROM public.session_questions sq WHERE sq.session_id = s.id AND sq.version_id IS NULL) THEN 'stored'
            ELSE 'legacy' END;
        -- After a rollback of 011 the list of questions is gone from finished sessions, and that
        -- of running ones was made anew. The paper, which never changes, still has it.
        UPDATE public.test_sessions s SET question_ids = l.ids
        FROM (SELECT p.session_id, array_agg(v.question_id ORDER BY i.n) AS ids, count(*) AS n, cardinality(p.version_ids) AS total
              FROM public.exam_papers p CROSS JOIN LATERAL unnest(p.version_ids) WITH ORDINALITY AS i(id, n)
              JOIN public.question_versions v ON v.id = i.id GROUP BY p.session_id) l
        WHERE l.session_id = s.id AND l.n = l.total AND s.question_ids IS DISTINCT FROM l.ids;
    END IF;
END $$;
COMMENT ON COLUMN public.test_sessions.content_state IS
    'stored / stored_late: must be graded from its stored paper. legacy: from before migration 012, has none. Never changes.';

-- After rollback_013.sql: sessions whose paper was already missing stay protected, and
-- questions that were archived are archived again unless someone changed them meanwhile.
DO $$ BEGIN
    IF to_regclass('exam_history_013.session_states') IS NOT NULL THEN
        UPDATE public.test_sessions s SET content_state = h.content_state FROM exam_history_013.session_states h WHERE h.id = s.id;
        UPDATE public.questions q SET status = 'archived' FROM exam_history_013.archived_questions h WHERE h.id = q.id AND q.status = 'rejected';
        DROP SCHEMA exam_history_013 CASCADE;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.keep_content_state() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    RAISE EXCEPTION 'How a session is graded cannot be changed';
END;
$$;
DROP TRIGGER IF EXISTS trg_keep_content_state ON public.test_sessions;
CREATE TRIGGER trg_keep_content_state BEFORE UPDATE ON public.test_sessions
    FOR EACH ROW WHEN (NEW.content_state IS DISTINCT FROM OLD.content_state)
    EXECUTE FUNCTION public.keep_content_state();

-- The paper of a session WITH answer keys (API only). NULL only for a legacy session; for any
-- other an exception when the paper is missing, incomplete or not the session's.
CREATE OR REPLACE FUNCTION public.exam_session_paper(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
    s public.test_sessions%ROWTYPE;
    p public.exam_papers%ROWTYPE;
    v_questions jsonb;
    v_ids uuid[];
BEGIN
    SELECT * INTO s FROM public.test_sessions WHERE id = p_session_id;
    IF NOT FOUND OR s.content_state = 'legacy' THEN RETURN NULL; END IF;

    IF s.session_type <> 'exam' THEN
        -- Practice and custom tests: the versions their questions were drawn with.
        SELECT jsonb_agg(v.content ORDER BY sq.created_at, sq.id) INTO v_questions
        FROM public.session_questions sq LEFT JOIN public.question_versions v ON v.id = sq.version_id AND v.question_id = sq.question_id
        WHERE sq.session_id = s.id HAVING count(*) = count(v.id);
        IF v_questions IS NULL THEN RAISE EXCEPTION 'Stored exam paper is missing or incomplete'; END IF;
        RETURN jsonb_build_object('captured', 'start', 'examSystem', NULL, 'scoringConfig', '{}'::jsonb, 'questions', v_questions);
    END IF;

    SELECT * INTO p FROM public.exam_papers WHERE session_id = s.id;
    SELECT jsonb_agg(v.content || jsonb_build_object('points', p.points[i.n]) ORDER BY i.n), array_agg(v.question_id ORDER BY i.n)
    INTO v_questions, v_ids
    FROM unnest(p.version_ids) WITH ORDINALITY AS i(id, n) JOIN public.question_versions v ON v.id = i.id;
    -- The same questions in the same order as the session, one version each.
    IF v_ids IS DISTINCT FROM s.question_ids OR cardinality(v_ids) IS DISTINCT FROM cardinality(p.version_ids)
       OR p.captured IS DISTINCT FROM (CASE s.content_state WHEN 'stored' THEN 'start' ELSE 'in_progress' END) THEN
        RAISE EXCEPTION 'Stored exam paper is missing or incomplete';
    END IF;
    RETURN jsonb_build_object(
        'captured', p.captured, 'capturedAt', p.captured_at, 'title', p.title, 'subject', p.subject,
        'examSystem', p.exam_system, 'scoringConfig', p.scoring_config, 'declaredCount', p.declared_count, 'pdfRef', p.pdf_ref,
        'questions', v_questions);
END;
$$;

-- As in 012; a session with a stored paper is only finished from that paper.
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
    v_given integer;
    v_ids uuid[];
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
    -- Only the questions this session was given can be graded, all of them, and never without
    -- the stored paper (exam_session_paper raises when it is missing or incomplete).
    IF s.content_state <> 'legacy' THEN
        SELECT count(*), array_agg((e.q->>'id')::uuid) INTO v_given, v_ids
        FROM jsonb_array_elements(public.exam_session_paper(s.id)->'questions') AS e(q);
        IF p_question_total IS DISTINCT FROM v_given
           OR EXISTS (SELECT 1 FROM jsonb_to_recordset(coalesce(p_attempts, '[]'::jsonb)) AS a(question_id uuid)
                      WHERE a.question_id IS NULL OR a.question_id <> ALL (v_ids))
           OR EXISTS (SELECT 1 FROM jsonb_to_recordset(coalesce(p_attempts, '[]'::jsonb)) AS a(question_id uuid)
                      GROUP BY a.question_id HAVING count(*) > 1) THEN
            RAISE EXCEPTION 'Result does not match the stored exam paper';
        END IF;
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
-- 5. Who may call what (as before: nothing new for students)
-- ------------------------------------------------------------------------------
DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'written_answer_text(text)', 'answer_run(text, boolean)', 'answer_readings(text)', 'answer_numbers(text)',
        'same_written_answer(text, text)', 'written_answer_parts(text)', 'written_answer_options(text)', 'ambiguous_answer_key(text)',
        'multipart_parts(text)', 'question_key_problem(public.questions)', 'option_text(text)',
        'question_content_problem(public.questions, boolean)', 'question_problem(public.questions, boolean)',
        'practice_answer_is_correct(public.questions, text)', 'questions_before_write()', 'exam_question_set(uuid)',
        'create_practice_session(uuid[])', 'generate_random_practice_session(text, text[], integer)', 'get_question_metadata(uuid[])',
        'check_practice_answer(uuid, uuid, text)', 'keep_content_state()', 'exam_session_paper(uuid)',
        'finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer, text)'
    ] LOOP
        EXECUTE format('ALTER FUNCTION public.%s OWNER TO postgres', f);
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
    END LOOP;
    FOREACH f IN ARRAY ARRAY['written_answer_text(text)', 'same_written_answer(text, text)', 'written_answer_options(text)',
        'exam_session_paper(uuid)', 'exam_question_set(uuid)',
        'finalize_exam_session(uuid, uuid, numeric, numeric, integer, integer, integer, jsonb, text, integer, text)'] LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
    END LOOP;
    FOREACH f IN ARRAY ARRAY['create_practice_session(uuid[])', 'generate_random_practice_session(text, text[], integer)',
        'get_question_metadata(uuid[])', 'check_practice_answer(uuid, uuid, text)'] LOOP
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
    END LOOP;
END $$;

COMMIT;
