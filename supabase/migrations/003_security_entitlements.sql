-- ==============================================================================
-- 003 — Entitlement enforcement in the database (pre-redesign security fixes)
-- ==============================================================================
-- See docs/redesign/audit.md ("Resolution status") for background. Fixes:
--
--   E2  create_exam_session() was granted to every authenticated user and never checked
--       is_hidden / is_premium / availability window / suspension, so the premium check in
--       POST /api/start-exam could be bypassed by calling the RPC directly.
--   B2  Practice/custom-test RPCs and get_question_metadata() ignored is_premium/is_hidden,
--       and bookmarks could be inserted for ANY question id - combined with the
--       "Users view bookmarked questions" policy that exposed premium answer keys.
--   S2  The Pricing page sells a "Plus" plan and the admin panel can assign it, but
--       profiles.subscription_tier only allowed 'free' and 'pro'.
--   --  The fallback "Users insert own profile" policy let a user whose profile row was
--       missing insert one with role = 'admin' or a paid subscription.
--   I1  Adds test_sessions.essay_graded_at so the server can allow exactly one AI essay
--       grading per exam session for users without a subscription.
--
-- Additive and idempotent: every function keeps its existing signature and return type,
-- existing rows are untouched, and the tier constraint is only widened.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Subscription tiers: allow 'plus' (S2)
-- ------------------------------------------------------------------------------
DO $$
DECLARE c record;
BEGIN
    FOR c IN
        SELECT con.conname
        FROM pg_constraint con
        JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = ANY (con.conkey)
        WHERE con.conrelid = 'public.profiles'::regclass
          AND con.contype = 'c'
          AND att.attname = 'subscription_tier'
    LOOP
        EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT %I', c.conname);
    END LOOP;
END $$;

ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_subscription_tier_check
    CHECK (subscription_tier IN ('free', 'plus', 'pro'));

-- ------------------------------------------------------------------------------
-- 2. Entitlement helpers (caller-scoped: they only ever answer for auth.uid())
-- ------------------------------------------------------------------------------

-- Same rule as lib/entitlements.js (server) and src/lib/entitlements.js (client):
-- a paid tier, an expiry in the future, and not suspended.
CREATE OR REPLACE FUNCTION public.has_active_subscription() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT coalesce((
        SELECT p.subscription_tier IN ('plus', 'pro')
           AND p.subscription_until IS NOT NULL
           AND p.subscription_until > now()
           AND NOT p.is_suspended
        FROM public.profiles p
        WHERE p.id = auth.uid()
    ), false)
$$;
ALTER FUNCTION public.has_active_subscription() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.has_active_subscription() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_active_subscription() TO authenticated;

-- Can the caller see this test's questions right now (practice, custom tests, metadata)?
CREATE OR REPLACE FUNCTION public.can_access_test(p_test_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.is_admin() OR coalesce((
        SELECT NOT mt.is_hidden AND (NOT mt.is_premium OR public.has_active_subscription())
        FROM public.mock_tests mt
        WHERE mt.id = p_test_id
    ), false)
$$;
ALTER FUNCTION public.can_access_test(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.can_access_test(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_access_test(uuid) TO authenticated;

-- Has the caller legitimately been shown this question before (sat its exam, had it in a
-- practice session, answered it, or already bookmarked it)? Used so that lapsed subscribers
-- can still review/retry their own mistakes and bookmarks.
CREATE OR REPLACE FUNCTION public.was_served_question(p_question_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.questions q
        JOIN public.test_sessions ts ON ts.test_id = q.test_id
        WHERE q.id = p_question_id AND ts.user_id = auth.uid() AND ts.session_type = 'exam'
    ) OR EXISTS (
        SELECT 1 FROM public.session_questions sq
        JOIN public.test_sessions ts ON ts.id = sq.session_id
        WHERE sq.question_id = p_question_id AND ts.user_id = auth.uid()
    ) OR EXISTS (
        SELECT 1 FROM public.attempts a WHERE a.question_id = p_question_id AND a.user_id = auth.uid()
    ) OR EXISTS (
        SELECT 1 FROM public.bookmarks b WHERE b.question_id = p_question_id AND b.user_id = auth.uid()
    )
$$;
ALTER FUNCTION public.was_served_question(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.was_served_question(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.was_served_question(uuid) TO authenticated;

-- ------------------------------------------------------------------------------
-- 3. create_exam_session: enforce suspension, visibility, schedule and premium (E2)
-- ------------------------------------------------------------------------------
-- Error messages are matched by POST /api/start-exam (server.js); keep them stable.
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

-- ------------------------------------------------------------------------------
-- 4. Practice / custom-test RPCs only use questions the caller may access (B2)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_random_practice_session(
    p_subject text, p_difficulties text[], p_limit integer
)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
      AND public.can_access_test(mt.id)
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
ALTER FUNCTION public.generate_random_practice_session(text, text[], integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.generate_random_practice_session(text, text[], integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_random_practice_session(text, text[], integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.create_practice_session(p_question_ids uuid[])
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_session_id uuid;
BEGIN
    IF p_question_ids IS NULL OR array_length(p_question_ids, 1) IS NULL THEN
        RAISE EXCEPTION 'No questions provided';
    END IF;

    INSERT INTO public.test_sessions (user_id, status, session_type, started_at)
    VALUES (auth.uid(), 'in_progress', 'practice', now())
    RETURNING id INTO v_session_id;

    -- Accessible now (free/visible test, or an active subscription), or previously served
    -- to this user (retrying their own mistakes / bookmarks).
    INSERT INTO public.session_questions (session_id, question_id)
    SELECT v_session_id, q.id
    FROM public.questions q
    WHERE q.id = ANY (p_question_ids) AND q.status IN ('approved', 'published')
      AND (public.can_access_test(q.test_id) OR public.was_served_question(q.id))
    ON CONFLICT (session_id, question_id) DO NOTHING;

    IF NOT EXISTS (SELECT 1 FROM public.session_questions WHERE session_id = v_session_id) THEN
        DELETE FROM public.test_sessions WHERE id = v_session_id;
        RAISE EXCEPTION 'No accessible questions in this selection';
    END IF;

    RETURN v_session_id;
END;
$$;
ALTER FUNCTION public.create_practice_session(uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_practice_session(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_practice_session(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_question_metadata(p_test_ids uuid[])
RETURNS TABLE (id uuid, test_id uuid, topic text, subtopic text, difficulty text, question_type text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT q.id, q.test_id, q.topic, q.subtopic, q.difficulty, q.question_type
    FROM public.questions q
    WHERE q.test_id = ANY (p_test_ids) AND q.status IN ('approved', 'published')
      AND public.can_access_test(q.test_id);
$$;
ALTER FUNCTION public.get_question_metadata(uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_question_metadata(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_question_metadata(uuid[]) TO authenticated;

-- ------------------------------------------------------------------------------
-- 5. Bookmarks: only for questions the user was actually served (B2)
-- ------------------------------------------------------------------------------
-- The "Users view bookmarked questions" policy on public.questions exposes the full row
-- (including the answer key) for bookmarked questions, so the INSERT has to be limited to
-- questions the user has legitimately seen. Reading/deleting own bookmarks is unchanged.
DROP POLICY IF EXISTS "Manage own bookmarks" ON public.bookmarks;
DROP POLICY IF EXISTS "Read own bookmarks" ON public.bookmarks;
DROP POLICY IF EXISTS "Delete own bookmarks" ON public.bookmarks;
DROP POLICY IF EXISTS "Bookmark served questions" ON public.bookmarks;
CREATE POLICY "Read own bookmarks" ON public.bookmarks
    FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "Delete own bookmarks" ON public.bookmarks
    FOR DELETE USING (auth.uid() = user_id);
-- Notes on a bookmark (BookmarksView) - the row can't be re-pointed at an unseen question.
DROP POLICY IF EXISTS "Update own bookmarks" ON public.bookmarks;
CREATE POLICY "Update own bookmarks" ON public.bookmarks
    FOR UPDATE USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id AND (public.is_admin() OR public.was_served_question(question_id)));
CREATE POLICY "Bookmark served questions" ON public.bookmarks
    FOR INSERT WITH CHECK (
        auth.uid() = user_id
        AND (public.is_admin() OR public.was_served_question(question_id))
    );

-- ------------------------------------------------------------------------------
-- 6. Profiles: the self-insert fallback can only create a plain free profile
-- ------------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users insert own profile" ON public.profiles;
CREATE POLICY "Users insert own profile" ON public.profiles
    FOR INSERT WITH CHECK (
        auth.uid() = id
        AND role = 'user'
        AND subscription_tier = 'free'
        AND subscription_until IS NULL
        AND is_suspended = false
    );

-- ------------------------------------------------------------------------------
-- 7. Anonymous reads fail closed instead of erroring
-- ------------------------------------------------------------------------------
-- Every admin policy calls is_admin(), which was only executable by `authenticated`, so ANY
-- anonymous query against an RLS table (even the public list of visible mock tests) raised
-- "permission denied for function is_admin". is_admin() returns false without a JWT, so
-- letting anon execute it only makes those policies evaluate normally.
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;

-- ------------------------------------------------------------------------------
-- 8. One AI essay grading per exam session for non-subscribers (I1)
-- ------------------------------------------------------------------------------
ALTER TABLE public.test_sessions ADD COLUMN IF NOT EXISTS essay_graded_at timestamptz;

COMMIT;
