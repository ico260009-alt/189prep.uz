-- Rollback for migrations 003-006 on the production project (Supabase "test", huypttxfusayjkacsuod).
-- Captured from production on 2026-12-18 before 003-006 were applied: the definitions below are
-- production's own (pg_get_functiondef / pg_policies), with Windows line endings normalised.
-- It restores the pre-migration schema. It deletes nothing users wrote before the migration.
-- Lost on rollback: rows written after the migration into the new tables user_presence and
-- subscription_renewals, and the new test_sessions.essay_graded_at column.
BEGIN;

-- 006
DROP FUNCTION IF EXISTS public.admin_renew_subscription(uuid, integer, uuid, boolean);
DROP FUNCTION IF EXISTS public.subscription_renewal_start(text, timestamptz, timestamptz);
DROP FUNCTION IF EXISTS public.add_subscription_months(timestamptz, integer);
DROP TABLE IF EXISTS public.subscription_renewals;
-- 005
DROP FUNCTION IF EXISTS public.touch_presence();
DROP TABLE IF EXISTS public.user_presence;
-- 004
DROP FUNCTION IF EXISTS public.finalize_exam_submission(uuid, uuid, numeric, jsonb, integer);
-- 003: new objects
ALTER TABLE public.test_sessions DROP COLUMN IF EXISTS essay_graded_at;
DROP POLICY IF EXISTS "Read own bookmarks" ON public.bookmarks;
DROP POLICY IF EXISTS "Delete own bookmarks" ON public.bookmarks;
DROP POLICY IF EXISTS "Update own bookmarks" ON public.bookmarks;
DROP POLICY IF EXISTS "Bookmark served questions" ON public.bookmarks;

-- 003: restore production's previous policies
DROP POLICY IF EXISTS "Manage own bookmarks" ON public.bookmarks;
CREATE POLICY "Manage own bookmarks" ON public.bookmarks AS PERMISSIVE FOR ALL TO public USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
DROP POLICY IF EXISTS "Users insert own profile" ON public.profiles;
CREATE POLICY "Users insert own profile" ON public.profiles AS PERMISSIVE FOR INSERT TO public WITH CHECK ((auth.uid() = id));

-- 003: the tier constraint is re-created with the same definition production had
ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_subscription_tier_check, ADD CONSTRAINT profiles_subscription_tier_check CHECK ((subscription_tier = ANY (ARRAY['free'::text, 'plus'::text, 'pro'::text])));

-- 003: restore production's previous function bodies
CREATE OR REPLACE FUNCTION public.create_exam_session(p_test_id uuid)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_duration integer;
    v_existing uuid;
    v_new_id uuid;
BEGIN
    SELECT duration_minutes INTO v_duration FROM public.mock_tests WHERE id = p_test_id;
    IF v_duration IS NULL THEN
        RAISE EXCEPTION 'Test not found';
    END IF;
    SELECT id INTO v_existing FROM public.test_sessions
    WHERE user_id = auth.uid() AND test_id = p_test_id AND status = 'in_progress'
      AND session_type = 'exam' AND expires_at > now();
    IF v_existing IS NOT NULL THEN
        RETURN v_existing;
    END IF;
    UPDATE public.test_sessions SET status = 'abandoned'
    WHERE user_id = auth.uid() AND status = 'in_progress' AND session_type = 'exam';
    INSERT INTO public.test_sessions (user_id, test_id, status, session_type, started_at, expires_at)
    VALUES (auth.uid(), p_test_id, 'in_progress', 'exam', now(), now() + (v_duration || ' minutes')::interval)
    RETURNING id INTO v_new_id;
    RETURN v_new_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_practice_session(p_question_ids uuid[])
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_session_id uuid;
BEGIN
    IF p_question_ids IS NULL OR array_length(p_question_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'No questions provided';
    END IF;
    INSERT INTO public.test_sessions (user_id, status, session_type, started_at)
    VALUES (auth.uid(), 'in_progress', 'practice', now())
    RETURNING id INTO v_session_id;
    INSERT INTO public.session_questions (session_id, question_id)
    SELECT v_session_id, q.id
    FROM public.questions q
    WHERE q.id = ANY (p_question_ids) AND q.status IN ('approved', 'published')
    ON CONFLICT (session_id, question_id) DO NOTHING;
    RETURN v_session_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.generate_random_practice_session(p_subject text, p_difficulties text[], p_limit integer)
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
    v_session_id uuid;
BEGIN
    IF p_limit IS NULL OR p_limit <= 0 OR p_limit > 200 THEN
        RAISE EXCEPTION 'Invalid question count requested';
    END IF;
    INSERT INTO public.test_sessions (user_id, status, session_type, started_at)
    VALUES (auth.uid(), 'in_progress', 'practice', now())
    RETURNING id INTO v_session_id;
    INSERT INTO public.session_questions (session_id, question_id)
    SELECT v_session_id, q.id
    FROM public.questions q
    JOIN public.mock_tests mt ON mt.id = q.test_id
    WHERE q.status IN ('approved', 'published')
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
$function$;

CREATE OR REPLACE FUNCTION public.get_question_metadata(p_test_ids uuid[])
 RETURNS TABLE(id uuid, test_id uuid, topic text, subtopic text, difficulty text, question_type text)
 LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$
    SELECT q.id, q.test_id, q.topic, q.subtopic, q.difficulty, q.question_type
    FROM public.questions q
    WHERE q.test_id = ANY (p_test_ids) AND q.status IN ('approved', 'published');
$function$;

-- 003: new helpers (dropped last, after the functions that call them are restored)
DROP FUNCTION IF EXISTS public.was_served_question(uuid);
DROP FUNCTION IF EXISTS public.can_access_test(uuid);
DROP FUNCTION IF EXISTS public.has_active_subscription();

-- Production granted EXECUTE on these to anon, authenticated and service_role
GRANT EXECUTE ON FUNCTION public.create_exam_session(uuid), public.create_practice_session(uuid[]),
  public.generate_random_practice_session(text, text[], integer), public.get_question_metadata(uuid[])
  TO anon, authenticated, service_role;

COMMIT;
