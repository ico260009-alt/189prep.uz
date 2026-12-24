-- What migrations 012 and 013 will find, and which exams will then refuse to start.
-- Reads only: the rule functions below are temporary copies, the transaction is read-only
-- after them, and everything ends with ROLLBACK. Prints test titles, question numbers and
-- counts: no student data, no question text, no keys.
--
-- Run on a database at 011 (before applying them), or later at any time. The rules are the
-- ones the database itself applies: tests/db/preflight.test.js checks that every copy equals
-- the migration and that the result equals exam_question_set after migrating.
BEGIN;

-- Question numbers as 012 will leave them.
CREATE TEMP VIEW future_order AS
WITH broken AS (
    SELECT test_id FROM public.questions WHERE test_id IS NOT NULL AND status <> 'archived'
    GROUP BY test_id
    HAVING count(*) FILTER (WHERE order_num IS NULL OR order_num < 1) > 0 OR count(DISTINCT order_num) < count(order_num)
)
SELECT q.id, CASE WHEN b.test_id IS NULL THEN q.order_num
                  ELSE (row_number() OVER (PARTITION BY q.test_id, q.status = 'archived' ORDER BY q.order_num NULLS LAST, q.created_at, q.id))::integer END AS n
FROM public.questions q LEFT JOIN broken b ON b.test_id = q.test_id;

CREATE FUNCTION pg_temp.question_options(p_options jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v jsonb := p_options;
BEGIN
    IF jsonb_typeof(v) = 'string' THEN
        BEGIN v := (v #>> '{}')::jsonb; EXCEPTION WHEN OTHERS THEN RETURN NULL; END;
    END IF;
    RETURN CASE WHEN jsonb_typeof(v) = 'array' THEN v END;
END;
$$;

CREATE FUNCTION pg_temp.question_correct_index(q public.questions)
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
    FROM (SELECT pg_temp.question_options(q.options) AS opts) o
$$;

CREATE FUNCTION pg_temp.written_answer_text(t text)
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

CREATE FUNCTION pg_temp.answer_run(p_run text, p_grouped boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT CASE
        WHEN p_run ~ '^[1-9][0-9]{0,2}((,[0-9]{3}){2,}|(,[0-9]{3})+\.[0-9]+)$' THEN replace(p_run, ',', '')
        WHEN p_run ~ '^[0-9]*,[0-9]+$' THEN
            replace(p_run, ',', CASE WHEN p_grouped AND p_run ~ '^[1-9][0-9]{0,2},[0-9]{3}$' THEN '' ELSE '.' END)
        ELSE p_run END
$$;

CREATE FUNCTION pg_temp.answer_readings(t text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    x text;
    v_decimal text;
    v_grouped text;
BEGIN
    IF t ~ '[(\[{]' THEN RETURN ARRAY[pg_temp.written_answer_text(t)]; END IF;
    x := pg_temp.written_answer_text(regexp_replace(public.plain_number_text(t), '\s+,\s*|\s*,\s+', ',' || chr(1), 'g'));
    SELECT coalesce(string_agg(pg_temp.answer_run(r.m[1], false), '' ORDER BY r.n), ''),
           coalesce(string_agg(pg_temp.answer_run(r.m[1], true), '' ORDER BY r.n), '')
    INTO v_decimal, v_grouped
    FROM regexp_matches(x, '([0-9.,]+|[^0-9.,]+)', 'g') WITH ORDINALITY AS r(m, n);
    RETURN CASE WHEN v_decimal = v_grouped THEN ARRAY[v_decimal] ELSE ARRAY[v_decimal, v_grouped] END;
END;
$$;

CREATE FUNCTION pg_temp.answer_numbers(t text)
RETURNS numeric[] LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT coalesce(array_agg(CASE WHEN r ~ '^[-+]?([0-9]+([.,][0-9]*)?|[.,][0-9]+)(e[-+]?[0-9]{1,3})?$'
                                   THEN replace(r, ',', '.')::numeric END)
                    FILTER (WHERE r ~ '^[-+]?([0-9]+([.,][0-9]*)?|[.,][0-9]+)(e[-+]?[0-9]{1,3})?$'), '{}')
    FROM unnest(pg_temp.answer_readings(t)) AS r
$$;

CREATE FUNCTION pg_temp.written_answer_parts(p_key text)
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

CREATE FUNCTION pg_temp.ambiguous_answer_key(p_key text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT coalesce(bool_or(
        (p ~ '^[-+]?[1-9][0-9]{0,2}(,[0-9]{3}){2,}$' AND p !~ ',0[0-9]{2}(,|$)')
        OR (p !~ '^[-+]?[0-9./]+(,[-+]?[0-9./]+){2,}$' AND cardinality(pg_temp.answer_readings(p)) > 1)), false)
    FROM unnest(pg_temp.written_answer_parts(p_key)) AS p
$$;

CREATE FUNCTION pg_temp.multipart_parts(t text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE v jsonb;
BEGIN
    BEGIN v := t::jsonb; EXCEPTION WHEN OTHERS THEN RETURN ARRAY['', '']; END;
    IF jsonb_typeof(v) IS DISTINCT FROM 'object' THEN RETURN ARRAY['', '']; END IF;
    RETURN ARRAY(SELECT CASE WHEN jsonb_typeof(v->p) IN ('string', 'number') THEN btrim(v->>p) ELSE '' END
                 FROM unnest(ARRAY['a', 'b']) WITH ORDINALITY AS u(p, n) ORDER BY n);
END;
$$;

CREATE FUNCTION pg_temp.question_key_problem(q public.questions)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_n integer := coalesce(jsonb_array_length(pg_temp.question_options(q.options)), 0);
    v_key text := coalesce(q.correct_answer_text, '');
    v_parts text[];
BEGIN
    IF q.question_type IN ('mcq', 'matching', 'true_false') THEN
        IF q.question_type = 'true_false' AND v_n <> 2 THEN RETURN 'options'; END IF;
        IF pg_temp.question_correct_index(q) IS NULL THEN RETURN 'no_key'; END IF;
    ELSIF q.question_type = 'numeric' THEN
        v_n := cardinality(pg_temp.answer_numbers(v_key));
        IF v_n <> 1 THEN RETURN CASE WHEN v_n = 0 THEN 'no_key' ELSE 'ambiguous_key' END; END IF;
        IF q.answer_tolerance < 0 OR q.answer_tolerance::text IN ('NaN', 'Infinity', '-Infinity') THEN RETURN 'tolerance'; END IF;
    ELSIF q.question_type = 'multi_select' THEN
        v_key := regexp_replace(v_key, '[\[\]\s]', '', 'g');
        IF v_key !~ '^\d{1,3}(,\d{1,3})*$' THEN RETURN 'no_key'; END IF;
        IF EXISTS (SELECT 1 FROM unnest(string_to_array(v_key, ',')) x WHERE x::integer >= v_n) THEN RETURN 'key_range'; END IF;
    ELSIF q.question_type = 'written' THEN
        IF cardinality(public.written_answer_options(v_key)) = 0 THEN RETURN 'no_key'; END IF;
        IF pg_temp.ambiguous_answer_key(v_key) THEN RETURN 'ambiguous_key'; END IF;
    ELSIF q.question_type = 'multipart_ab' THEN
        v_parts := pg_temp.multipart_parts(v_key);
        IF v_parts[1] = '' OR v_parts[2] = '' THEN RETURN 'no_key'; END IF;
        IF cardinality(pg_temp.answer_readings(v_parts[1])) > 1 OR cardinality(pg_temp.answer_readings(v_parts[2])) > 1 THEN RETURN 'ambiguous_key'; END IF;
    END IF;
    RETURN NULL;
END;
$$;

CREATE FUNCTION pg_temp.option_text(t text)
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

CREATE FUNCTION pg_temp.question_content_problem(q public.questions, p_pdf boolean)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE
    v_image boolean := btrim(coalesce(q.image_url, '')) <> '';
    v_options jsonb := pg_temp.question_options(q.options);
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
    SELECT array_agg(pg_temp.option_text(o) ORDER BY n), count(*) FILTER (WHERE pg_temp.option_text(o) = '')
    INTO v_texts, v_blank FROM jsonb_array_elements_text(v_options) WITH ORDINALITY AS e(o, n);
    IF v_blank > 0 AND q.question_type <> 'matching' AND NOT (v_image AND v_blank = cardinality(v_texts)) THEN
        v_key := CASE WHEN q.question_type = 'multi_select' THEN regexp_replace(coalesce(q.correct_answer_text, ''), '[\[\]\s]', '', 'g')
                      ELSE pg_temp.question_correct_index(q)::text END;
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

CREATE FUNCTION pg_temp.question_problem(q public.questions, p_pdf boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
    SELECT coalesce(pg_temp.question_key_problem(q), pg_temp.question_content_problem(q, p_pdf))
$$;

CREATE FUNCTION pg_temp.exam_question_set(
    p_test_id uuid, OUT question_ids uuid[], OUT held_back integer, OUT declared integer, OUT ready boolean, OUT problem text
)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE
    t public.mock_tests%ROWTYPE;
    v_n integer;
    v_orders integer[];
    v_subjects text[];
BEGIN
    SELECT * INTO t FROM public.mock_tests WHERE id = p_test_id;
    SELECT coalesce(array_agg(q.id ORDER BY f.n) FILTER (WHERE u.ok), '{}'),
           array_agg(f.n ORDER BY f.n) FILTER (WHERE u.ok),
           (count(*) FILTER (WHERE NOT u.ok))::integer
    INTO question_ids, v_orders, held_back
    FROM public.questions q JOIN pg_temp.future_order f ON f.id = q.id
    CROSS JOIN LATERAL (SELECT q.status IN ('approved', 'published') AND pg_temp.question_problem(q, btrim(coalesce(t.pdf_url, '')) <> '') IS NULL AS ok) u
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

SET TRANSACTION READ ONLY;

-- 1. Tests that 012 renumbers (repeated, missing or below-1 numbers).
SELECT 'renumbered' AS finding, t.title, t.exam_system, count(*) AS questions,
       count(*) - count(DISTINCT q.order_num) AS repeated_or_missing
FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id WHERE q.status <> 'archived'
GROUP BY t.id HAVING count(*) <> count(DISTINCT q.order_num) OR min(q.order_num) < 1
ORDER BY t.title;

-- 2. Approved questions that will not count, and why. An admin has to correct them.
--    ambiguous_key: a number such as "1,250" that can be 1250 or 1.25.
SELECT 'approved question will not count' AS finding, t.title, p.problem, count(*) AS questions,
       string_agg(coalesce(f.n::text, '-'), ',' ORDER BY f.n) AS numbers
FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id JOIN pg_temp.future_order f ON f.id = q.id
CROSS JOIN LATERAL (SELECT pg_temp.question_problem(q, btrim(coalesce(t.pdf_url, '')) <> '') AS problem) p
WHERE q.status IN ('approved', 'published') AND p.problem IS NOT NULL
GROUP BY t.id, p.problem ORDER BY t.title, p.problem;

-- 3. Approved single-choice questions that hold both an index and a text key that disagree
--    (a leftover of a type change, or numeric options). From 012 on the index decides.
SELECT 'index and text key disagree' AS finding, t.title, count(*) AS questions
FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id
WHERE q.status IN ('approved', 'published') AND q.question_type IN ('mcq', 'matching', 'true_false')
  AND q.correct_option_index IS NOT NULL AND btrim(coalesce(q.correct_answer_text, '')) <> ''
  AND btrim(coalesce(pg_temp.question_options(q.options) ->> q.correct_option_index, '')) <> btrim(q.correct_answer_text)
GROUP BY t.id ORDER BY t.title;

-- 4. To look at, not an error: written keys with a comma between two digits and no space.
--    "5,6" is the number 5.6. If two answers were meant, it has to be "5, 6".
SELECT 'written key read as a decimal' AS finding, t.title, count(*) AS questions, string_agg(coalesce(f.n::text, '-'), ',' ORDER BY f.n) AS numbers
FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id JOIN pg_temp.future_order f ON f.id = q.id
WHERE q.status IN ('approved', 'published') AND q.question_type = 'written' AND q.correct_answer_text ~ '(^|[^0-9,])[0-9]+,[0-9]+($|[^0-9,])'
  AND NOT pg_temp.ambiguous_answer_key(q.correct_answer_text)
GROUP BY t.id ORDER BY t.title;

-- 5. Every test that will refuse to start, with the reason the server gives.
SELECT CASE WHEN t.is_hidden THEN 'hidden test would not start' ELSE 'visible test will not start' END AS finding,
       t.title, t.exam_system, s.problem, t.question_count AS declared, cardinality(s.question_ids) AS usable, s.held_back AS not_usable
FROM public.mock_tests t CROSS JOIN LATERAL pg_temp.exam_question_set(t.id) s
WHERE NOT s.ready ORDER BY t.is_hidden, t.title;

-- 6. Exams under way (012 stores their paper as it is now) and finished ones (no paper: their
--    original content is not known).
SELECT 'exam sessions' AS finding, status, count(*) FROM public.test_sessions
WHERE session_type = 'exam' GROUP BY status ORDER BY status;

ROLLBACK;
