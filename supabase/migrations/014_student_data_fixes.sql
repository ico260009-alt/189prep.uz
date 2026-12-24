-- ==============================================================================
-- 014 — Student data fixes (functional QA, December 2026)
-- ==============================================================================
--   1. bookmarks.note_text: the app reads and writes notes, no migration created the column.
--   2. get_my_question_texts(): text and topic (never a key) of questions the caller has
--      answered or bookmarked. public.questions stays closed to students, so the Mistakes
--      and Bookmarks pages had nothing to show.
--   3. save_my_profile(): an emptied phone, university or exam date is cleared, and the time
--      of the exam is kept. update_my_profile() stays for web versions already open.
--   4. get_test_participant_counts(): how many people took each visible test. The view
--      mock_tests_with_unique_users counts only the caller's own sessions (row security).
--   5. essay_results: the AI essay grade of an exam, shown again with the stored result.
--
-- Only adds objects: no existing row, function, policy or view changes.
-- Deploy order: BEFORE the web/API version that uses it. That version also works without
-- 014, as before it (no notes, no texts, no stored essay grades).
-- Rollback: docs/redesign/prod-backup/rollback_014.sql
-- ==============================================================================

BEGIN;

ALTER TABLE public.bookmarks ADD COLUMN IF NOT EXISTS note_text text;

CREATE OR REPLACE FUNCTION public.get_my_question_texts(p_question_ids uuid[])
RETURNS TABLE (id uuid, text text, topic text, test_title text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT q.id, q.text, q.topic, t.title
    FROM public.questions q
    LEFT JOIN public.mock_tests t ON t.id = q.test_id
    WHERE q.id = ANY (p_question_ids)
      AND (EXISTS (SELECT 1 FROM public.attempts a WHERE a.question_id = q.id AND a.user_id = auth.uid())
           OR EXISTS (SELECT 1 FROM public.bookmarks b WHERE b.question_id = q.id AND b.user_id = auth.uid()))
    LIMIT 1000
$$;
ALTER FUNCTION public.get_my_question_texts(uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_my_question_texts(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_question_texts(uuid[]) TO authenticated;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS exam_time time;

-- The whole form as it is on screen: NULL or '' clears a field, except the name.
CREATE OR REPLACE FUNCTION public.save_my_profile(
    p_full_name text,
    p_phone text,
    p_target_university text,
    p_target_score text,
    p_exam_date date,
    p_exam_time time
)
RETURNS public.profiles
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_phone text := NULLIF(btrim(p_phone), '');
    v_profile public.profiles;
BEGIN
    IF v_phone IS NOT NULL AND v_phone !~ '^\+?[0-9]{9,15}$' THEN
        RAISE EXCEPTION 'Invalid phone number format';
    END IF;

    UPDATE public.profiles SET
        full_name = COALESCE(public.clean_display_text(p_full_name, 80), full_name),
        phone = v_phone,
        target_university = NULLIF(btrim(p_target_university), ''),
        target_score = NULLIF(btrim(p_target_score), ''),
        exam_date = p_exam_date,
        exam_time = CASE WHEN p_exam_date IS NOT NULL THEN p_exam_time END,
        updated_at = now()
    WHERE id = auth.uid()
    RETURNING * INTO v_profile;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Profile not found';
    END IF;

    RETURN v_profile;
END;
$$;
ALTER FUNCTION public.save_my_profile(text, text, text, text, date, time) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.save_my_profile(text, text, text, text, date, time) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_my_profile(text, text, text, text, date, time) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_test_participant_counts()
RETURNS TABLE (test_id uuid, unique_users_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT s.test_id, count(DISTINCT s.user_id)
    FROM public.test_sessions s
    JOIN public.mock_tests t ON t.id = s.test_id AND t.is_hidden = false
    GROUP BY s.test_id
$$;
ALTER FUNCTION public.get_test_participant_counts() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_test_participant_counts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_test_participant_counts() TO authenticated;

-- Written and read only by the API (service role), like exam_papers.
CREATE TABLE IF NOT EXISTS public.essay_results (
    session_id uuid PRIMARY KEY REFERENCES public.test_sessions(id) ON DELETE CASCADE,
    result     jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.essay_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.essay_results FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.essay_results FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.essay_results TO service_role;

COMMIT;
