-- What migration 012 will find. Read-only, counts and test titles only: no student data, no
-- question text, no keys. Run on a database at 011, before applying 012.
BEGIN TRANSACTION READ ONLY;

-- 1. Tests that 012 renumbers (repeated, missing or below-1 numbers).
SELECT 'renumbered' AS finding, t.title, t.exam_system, count(*) AS questions,
       count(*) - count(DISTINCT q.order_num) AS repeated_or_missing
FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id
GROUP BY t.id HAVING count(*) <> count(DISTINCT q.order_num) OR min(q.order_num) < 1
ORDER BY t.title;

-- 2. Approved single-choice questions without a usable index. Those with only a text key keep
--    working if exactly one option has that text.
SELECT 'approved without a valid option number' AS finding, t.title, count(*) AS questions,
       count(*) FILTER (WHERE q.correct_option_index IS NULL AND btrim(coalesce(q.correct_answer_text, '')) <> '') AS only_text_key
FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id
WHERE q.status IN ('approved', 'published') AND q.question_type IN ('mcq', 'matching', 'true_false')
  AND (q.correct_option_index IS NULL OR q.correct_option_index < 0
       OR q.correct_option_index >= CASE WHEN jsonb_typeof(q.options) = 'array' THEN jsonb_array_length(q.options) ELSE 0 END)
GROUP BY t.id ORDER BY t.title;

-- 3. Approved single-choice questions that hold both an index and a text key that disagree
--    (a leftover of a type change, or numeric options). From 012 on the index decides.
SELECT 'index and text key disagree' AS finding, t.title, count(*) AS questions
FROM public.questions q JOIN public.mock_tests t ON t.id = q.test_id
WHERE q.status IN ('approved', 'published') AND q.question_type IN ('mcq', 'matching', 'true_false')
  AND q.correct_option_index IS NOT NULL AND btrim(coalesce(q.correct_answer_text, '')) <> ''
  AND btrim(coalesce(q.options ->> q.correct_option_index, '')) <> btrim(q.correct_answer_text)
GROUP BY t.id ORDER BY t.title;

-- 4. Visible DTM tests that will not start: approved count differs from the declared count,
--    or the test declares more than 90, or 90 without two different main subjects.
SELECT 'visible DTM test will not start' AS finding, t.title, t.question_count AS declared,
       count(q.id) FILTER (WHERE q.status IN ('approved', 'published')) AS approved, count(q.id) AS in_database
FROM public.mock_tests t LEFT JOIN public.questions q ON q.test_id = t.id
WHERE NOT t.is_hidden AND t.exam_system = 'dtm'
GROUP BY t.id
HAVING t.question_count IS NULL OR t.question_count > 90
    OR count(q.id) FILTER (WHERE q.status IN ('approved', 'published')) <> t.question_count
    OR (t.question_count = 90 AND (split_part(t.subject, '|', 1) = '' OR split_part(t.subject, '|', 2) = ''
        OR lower(btrim(split_part(t.subject, '|', 1))) = lower(btrim(split_part(t.subject, '|', 2)))))
ORDER BY t.title;

-- 5. Other visible tests with fewer approved questions than declared: these do not start either.
SELECT 'visible test will not start' AS finding, t.title, t.exam_system, t.question_count AS declared,
       count(q.id) FILTER (WHERE q.status IN ('approved', 'published')) AS approved
FROM public.mock_tests t LEFT JOIN public.questions q ON q.test_id = t.id
WHERE NOT t.is_hidden AND t.exam_system <> 'dtm'
GROUP BY t.id
HAVING count(q.id) FILTER (WHERE q.status IN ('approved', 'published')) < coalesce(t.question_count, 1)
ORDER BY t.title;

-- 6. Exams under way (their paper is stored as it is now) and finished ones (no paper: their
--    original content is not known).
SELECT 'exam sessions' AS finding, status, count(*) FROM public.test_sessions
WHERE session_type = 'exam' GROUP BY status ORDER BY status;

COMMIT;
