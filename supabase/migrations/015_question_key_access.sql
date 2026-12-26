-- ==============================================================================
-- 015: two ways to read answer keys, closed
-- ==============================================================================
-- Needs 009 only: it can be applied before 014, on its own. It changes no data and is safe
-- to run again. Verified by tests/db/question_key_access.test.js.

BEGIN;
SET LOCAL lock_timeout = '10s';

-- 1. "Users view bookmarked questions" (001) compares b.question_id with an unqualified id,
-- which is bookmarks.id. A student chooses the id of their own bookmark: one with
-- id = question_id made every question of the bank readable, with its key and explanation.
-- Students never need this policy: bookmarked questions reach them through the API
-- (learning_bookmarks), and the earlier version of the page got no text from it either.
DROP POLICY IF EXISTS "Users view bookmarked questions" ON public.questions;

-- 2. A running pause extends an exam, but is added to expires_at only when it ends (009).
-- Counted here too, or the keys of an exam paused near its end open before the student resumes.
CREATE OR REPLACE FUNCTION public.answer_key_locked_for(p_user_id uuid, p_test_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT p_test_id IS NOT NULL
       AND NOT coalesce((SELECT p.role = 'admin' FROM public.profiles p WHERE p.id = p_user_id), false)
       AND (
            EXISTS (
                SELECT 1 FROM public.test_sessions ts
                WHERE ts.user_id = p_user_id AND ts.test_id = p_test_id
                  AND ts.session_type = 'exam' AND ts.status = 'in_progress'
                  AND (ts.expires_at IS NULL OR public.exam_session_deadline(ts) + interval '60 seconds' > now())
            )
            OR public.test_schedule_sealed_for(p_user_id, p_test_id)
       )
$$;
ALTER FUNCTION public.answer_key_locked_for(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.answer_key_locked_for(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.answer_key_locked_for(uuid, uuid) TO service_role;

COMMIT;
