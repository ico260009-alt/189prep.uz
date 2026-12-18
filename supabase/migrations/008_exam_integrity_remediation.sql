-- ==============================================================================
-- 008 — Security remediation: exam integrity, suspension, Telegram identity,
--        free essay quota, attempt-cap race and privilege hardening
-- ==============================================================================
-- Fixes for the findings in docs/security-audit/04-SECURITY-FINDINGS.md, verified in
-- docs/security-audit/15-FP-CHECK-VERIFICATION.md. Remediation record:
-- docs/security-remediation/.
--
--   SEC-01   check_practice_answer() returned the answer key of any question that a
--            practice session could admit, including the questions of an exam the
--            caller was sitting right now. create_practice_session() admitted them
--            through two independent branches (can_access_test OR was_served_question),
--            so filtering only one branch could never close it.
--   SEC-01b  can_access_test() ignores the availability window, so the keys of a
--            scheduled mock could be read before it opened.
--            Fix: one predicate, answer_key_locked_for(user, test), decides whether a
--            test's keys are sealed for a user, and it is checked at the point of
--            DISCLOSURE (check_practice_answer) as well as at every point of admission
--            (create_practice_session, generate_random_practice_session; the schedule
--            part also filters get_question_metadata). A key is sealed while:
--              1. the user has an exam of that test in progress (deadline + 60 s grace),
--              2. the test has not opened yet (available_from in the future), or
--              3. the test has a closing time that has not passed and the user has not
--                 completed it (a scheduled mock is live for everyone until it closes).
--            Admins are never sealed out. Practice of unscheduled tests and post-exam
--            review are unchanged.
--   SEC-04   handle_new_user() accepted '0123' as Telegram id 123 (leading zero). Only
--            the canonical decimal form is accepted now, existing links that do not
--            belong to the reserved address are quarantined (recoverable), and a CHECK
--            constraint makes an identity collision impossible at the database level.
--   SEC-07   Suspension was enforced only when starting an exam. Practice RPCs now
--            refuse suspended accounts, and suspending an account ends its in-progress
--            exam and practice sessions (status 'abandoned', never scored).
--   SEC-13   check_practice_answer() read session_questions without a row lock, so two
--            concurrent calls could both pass the 3-attempt check. It now locks the row
--            (SELECT ... FOR UPDATE) before checking and incrementing.
--   SEC-18   A NULL answer made check_practice_answer() fail on a NOT NULL column (500).
--            NULL, empty and over-long answers are rejected explicitly.
--   SEC-03   Free AI essay grading was limited per *session*, and sessions are free and
--            unlimited. free_essay_gradings records one free grading per (user, essay
--            question), claimed atomically by a service-role-only function.
--   Hardening (rejected findings kept as hardening, see docs/security-remediation/):
--   SEC-06   EXECUTE on SECURITY DEFINER functions is revoked from anon and PUBLIC
--            (is_admin() stays callable by anon: the public mock_tests policy uses it).
--            The practice RPCs also refuse a missing auth.uid() explicitly.
--   SEC-08   Users can only change is_read on their own notifications.
--   SEC-20   Admin changes to profiles, questions, transactions and ip_blacklist are
--            written to admin_audit_logs.
--
-- Additive: no table or column is dropped, every function keeps its signature and
-- return type, and existing data is only touched by the Telegram quarantine (rows are
-- copied to public.telegram_link_quarantine first). Rollback:
-- docs/redesign/prod-backup/rollback_008.sql.
-- ==============================================================================

BEGIN;

-- ------------------------------------------------------------------------------
-- 1. Answer-key seal (SEC-01, SEC-01b)
-- ------------------------------------------------------------------------------
-- Internal helpers take an explicit user id, so they are NOT granted to anon/authenticated
-- (they would tell anyone whether another user has an exam in progress).

-- Schedule part (rules 2 and 3): the test is not open yet, or it is a scheduled mock that
-- is still open and this user has not completed it.
CREATE OR REPLACE FUNCTION public.test_schedule_sealed_for(p_user_id uuid, p_test_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT p_test_id IS NOT NULL
       AND NOT coalesce((SELECT p.role = 'admin' FROM public.profiles p WHERE p.id = p_user_id), false)
       AND EXISTS (
            SELECT 1 FROM public.mock_tests mt
            WHERE mt.id = p_test_id
              AND (
                   (mt.available_from IS NOT NULL AND now() < mt.available_from)
                OR (mt.available_until IS NOT NULL AND now() <= mt.available_until
                    AND NOT EXISTS (
                        SELECT 1 FROM public.test_sessions c
                        WHERE c.user_id = p_user_id AND c.test_id = p_test_id
                          AND c.session_type = 'exam' AND c.status = 'completed'))
              )
       )
$$;
ALTER FUNCTION public.test_schedule_sealed_for(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.test_schedule_sealed_for(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.test_schedule_sealed_for(uuid, uuid) TO service_role;

-- Full seal: rule 1 (the user is sitting this exam now, with the same 60 s grace as
-- finalize_exam_submission) or the schedule part.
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
                  AND (ts.expires_at IS NULL OR ts.expires_at + interval '60 seconds' > now())
            )
            OR public.test_schedule_sealed_for(p_user_id, p_test_id)
       )
$$;
ALTER FUNCTION public.answer_key_locked_for(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.answer_key_locked_for(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.answer_key_locked_for(uuid, uuid) TO service_role;

-- Caller-scoped form for RLS policies and clients.
CREATE OR REPLACE FUNCTION public.answer_key_locked(p_test_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT public.answer_key_locked_for(auth.uid(), p_test_id)
$$;
ALTER FUNCTION public.answer_key_locked(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.answer_key_locked(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.answer_key_locked(uuid) TO authenticated;

-- For the Express server (service role): which of these tests are sealed for a user.
-- POST /api/submit-exam uses it to withhold keys of sealed questions when a custom test
-- (practice session) is graded.
CREATE OR REPLACE FUNCTION public.answer_key_locked_tests(p_user_id uuid, p_test_ids uuid[])
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
    SELECT DISTINCT t FROM unnest(coalesce(p_test_ids, '{}'::uuid[])) AS t
    WHERE public.answer_key_locked_for(p_user_id, t)
$$;
ALTER FUNCTION public.answer_key_locked_tests(uuid, uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.answer_key_locked_tests(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.answer_key_locked_tests(uuid, uuid[]) TO service_role;

-- ------------------------------------------------------------------------------
-- 2. Practice RPCs (SEC-01, SEC-07, SEC-13, SEC-18, SEC-06)
-- ------------------------------------------------------------------------------
-- Error messages are matched by server.js (POST /api/check-answer, /api/start-practice);
-- keep them stable.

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

    -- SEC-13: lock the row, so a concurrent call for the same question waits here and then
    -- sees this call's attempt_count.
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

    SELECT * INTO v_q FROM public.questions WHERE id = p_question_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Question not found';
    END IF;

    -- SEC-01/01b: checked at the moment of disclosure, so a question admitted earlier
    -- (before the exam started, or before the test was scheduled) is sealed as well.
    -- Neither the verdict nor the key is returned, and no attempt is counted.
    IF public.answer_key_locked_for(v_uid, v_q.test_id) THEN
        RAISE EXCEPTION 'Question is locked until its exam is over';
    END IF;

    IF v_q.question_type = 'written' THEN
        v_is_correct := lower(v_answer) = ANY (
            SELECT lower(btrim(x)) FROM unnest(string_to_array(coalesce(v_q.correct_answer_text, ''), ',')) AS x
            WHERE btrim(x) <> ''
        );
    ELSE
        v_is_correct := (v_answer ~ '^\d{1,9}$') AND (v_answer::integer = v_q.correct_option_index);
    END IF;
    v_is_correct := coalesce(v_is_correct, false);
    v_finished := v_is_correct OR (v_sq.attempt_count + 1 >= v_max_attempts);

    UPDATE public.session_questions
    SET attempt_count = v_sq.attempt_count + 1,
        is_answered = v_finished,
        answered_at = CASE WHEN v_finished THEN now() ELSE answered_at END
    WHERE id = v_sq.id;

    INSERT INTO public.attempts (user_id, test_id, question_id, user_answer, is_correct, points_earned)
    VALUES (v_uid, v_q.test_id, p_question_id, v_answer, v_is_correct, CASE WHEN v_is_correct THEN v_q.points ELSE 0 END);

    -- Practice mode shows the answer after a check (unchanged product behaviour). This is
    -- only reached for questions whose keys are not sealed; for those, three wrong
    -- answers would reveal the key anyway, so withholding it on attempts 1-2 would add
    -- no confidentiality.
    RETURN jsonb_build_object(
        'isCorrect', v_is_correct,
        'correctOptionIndex', v_q.correct_option_index,
        'correctAnswer', v_q.correct_answer_text,
        'explanation_uz', v_q.explanation_uz,
        'explanation_ru', v_q.explanation_ru,
        'attemptsLeft', GREATEST(v_max_attempts - (v_sq.attempt_count + 1), 0)
    );
END;
$$;
ALTER FUNCTION public.check_practice_answer(uuid, uuid, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.check_practice_answer(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.check_practice_answer(uuid, uuid, text) TO authenticated;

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
ALTER FUNCTION public.create_practice_session(uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.create_practice_session(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_practice_session(uuid[]) TO authenticated;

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
ALTER FUNCTION public.generate_random_practice_session(text, text[], integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.generate_random_practice_session(text, text[], integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_random_practice_session(text, text[], integer) TO authenticated;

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
ALTER FUNCTION public.get_question_metadata(uuid[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_question_metadata(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_question_metadata(uuid[]) TO authenticated;

-- Never returned answer fields; now also refuses suspended accounts (SEC-07).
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
    SELECT q.id, q.test_id, q.order_num, q.text, q.image_url, q.options,
           q.points, q.topic, q.subtopic, q.difficulty, q.status, q.question_type
    FROM public.questions q
    JOIN public.session_questions sq ON sq.question_id = q.id
    WHERE sq.session_id = p_session_id;
END;
$$;
ALTER FUNCTION public.get_practice_questions(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_practice_questions(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_practice_questions(uuid) TO authenticated;

-- ------------------------------------------------------------------------------
-- 3. Suspension ends active sessions (SEC-07)
-- ------------------------------------------------------------------------------
-- Policy (also enforced per request by server.js requireActiveAccount): a suspended
-- account cannot load, answer or submit anything. Its in-progress exam and practice
-- sessions are closed as 'abandoned' (never scored) at the moment of suspension, so
-- lifting the suspension later does not reopen a half-finished attempt.
CREATE OR REPLACE FUNCTION public.close_sessions_on_suspension() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF NEW.is_suspended AND NOT coalesce(OLD.is_suspended, false) THEN
        UPDATE public.test_sessions SET status = 'abandoned'
        WHERE user_id = NEW.id AND status = 'in_progress';
    END IF;
    RETURN NEW;
END;
$$;
ALTER FUNCTION public.close_sessions_on_suspension() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.close_sessions_on_suspension() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_profiles_close_sessions_on_suspension ON public.profiles;
CREATE TRIGGER trg_profiles_close_sessions_on_suspension
    AFTER UPDATE OF is_suspended ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.close_sessions_on_suspension();

-- ------------------------------------------------------------------------------
-- 4. Telegram identity ownership (SEC-04)
-- ------------------------------------------------------------------------------
-- Same as 007 except the id must be in canonical decimal form (no leading zero), so
-- 'tg_0123@t.me' with telegram_id '0123' can no longer claim Telegram id 123.
CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_meta     jsonb := coalesce(NEW.raw_user_meta_data, '{}'::jsonb);
    v_tg_text  text  := v_meta->>'telegram_id';
    v_tg_id    bigint;
    v_tg_user  text;
    v_avatar   text  := v_meta->>'avatar_url';
BEGIN
    -- Only the reserved address minted by the server for this exact, signature-verified
    -- Telegram id may carry it, and only in canonical form.
    IF v_tg_text ~ '^[1-9][0-9]{0,14}$' AND lower(NEW.email) = 'tg_' || v_tg_text || '@t.me' THEN
        v_tg_id := v_tg_text::bigint;
        v_tg_user := CASE WHEN (v_meta->>'telegram_username') ~ '^[A-Za-z0-9_]{1,32}$'
                          THEN v_meta->>'telegram_username' END;
    END IF;

    IF v_avatar IS NULL OR v_avatar !~ '^https://[^\s]+$' OR length(v_avatar) > 500 THEN
        v_avatar := NULL;
    END IF;

    INSERT INTO public.profiles (id, email, full_name, avatar_url, telegram_id, telegram_username)
    VALUES (
        NEW.id,
        NEW.email,
        public.clean_display_text(coalesce(v_meta->>'full_name', v_meta->>'name'), 80),
        v_avatar,
        v_tg_id,
        v_tg_user
    )
    ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

-- Existing links that do not match the reserved address (squats made through the 001
-- trigger, or the 007 leading-zero form) are copied here, then cleared, so they can no
-- longer block the real Telegram user. Recoverable: the rows keep the original values.
CREATE TABLE IF NOT EXISTS public.telegram_link_quarantine (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    profile_id      uuid NOT NULL,
    email           text,
    telegram_id     bigint NOT NULL,
    telegram_username text,
    quarantined_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.telegram_link_quarantine ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.telegram_link_quarantine FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.telegram_link_quarantine FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.telegram_link_quarantine TO authenticated;   -- filtered to admins
DROP POLICY IF EXISTS "Admins read telegram quarantine" ON public.telegram_link_quarantine;
CREATE POLICY "Admins read telegram quarantine" ON public.telegram_link_quarantine
    FOR SELECT USING (public.is_admin());

INSERT INTO public.telegram_link_quarantine (profile_id, email, telegram_id, telegram_username)
SELECT p.id, p.email, p.telegram_id, p.telegram_username
FROM public.profiles p
WHERE p.telegram_id IS NOT NULL
  AND lower(coalesce(p.email, '')) <> 'tg_' || p.telegram_id::text || '@t.me';

UPDATE public.profiles p SET telegram_id = NULL, telegram_username = NULL
WHERE p.telegram_id IS NOT NULL
  AND lower(coalesce(p.email, '')) <> 'tg_' || p.telegram_id::text || '@t.me';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_telegram_id_reserved_email;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_telegram_id_reserved_email
    CHECK (telegram_id IS NULL OR (telegram_id > 0 AND lower(email) = 'tg_' || telegram_id::text || '@t.me'));

-- ------------------------------------------------------------------------------
-- 5. Free AI essay grading: one per (user, essay question) (SEC-03)
-- ------------------------------------------------------------------------------
-- The existing rule is "an essay inside a mock (or custom test) can be graded once for a
-- user without a subscription, so free mocks with an essay keep working". It was keyed by
-- session, and sessions are free and unlimited (retakes, new custom tests). It is now
-- keyed by the essay question itself, so each essay can be graded free once per user.
-- Written only by the service role (POST /api/grade-essay); users and admins may read.
CREATE TABLE IF NOT EXISTS public.free_essay_gradings (
    user_id      uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    question_id  uuid NOT NULL REFERENCES public.questions (id) ON DELETE CASCADE,
    session_id   uuid REFERENCES public.test_sessions (id) ON DELETE SET NULL,
    status       text NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'graded')),
    claimed_at   timestamptz NOT NULL DEFAULT now(),
    graded_at    timestamptz,
    PRIMARY KEY (user_id, question_id)
);
ALTER TABLE public.free_essay_gradings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.free_essay_gradings FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.free_essay_gradings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.free_essay_gradings TO authenticated;
DROP POLICY IF EXISTS "Read own free essay gradings" ON public.free_essay_gradings;
CREATE POLICY "Read own free essay gradings" ON public.free_essay_gradings
    FOR SELECT USING (auth.uid() = user_id OR public.is_admin());

-- Atomic claim. True when this call owns the free grading: a new row, or a stale claim
-- (the request that made it died before completing or releasing it).
CREATE OR REPLACE FUNCTION public.claim_free_essay_grading(p_user_id uuid, p_question_id uuid, p_session_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ok boolean;
BEGIN
    INSERT INTO public.free_essay_gradings AS f (user_id, question_id, session_id)
    VALUES (p_user_id, p_question_id, p_session_id)
    ON CONFLICT (user_id, question_id) DO UPDATE
        SET session_id = EXCLUDED.session_id, claimed_at = now()
        WHERE f.status = 'claimed' AND f.claimed_at < now() - interval '10 minutes'
    RETURNING true INTO v_ok;
    RETURN coalesce(v_ok, false);
END;
$$;
ALTER FUNCTION public.claim_free_essay_grading(uuid, uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.claim_free_essay_grading(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_free_essay_grading(uuid, uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_free_essay_grading(p_user_id uuid, p_question_id uuid)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    UPDATE public.free_essay_gradings SET status = 'graded', graded_at = now()
    WHERE user_id = p_user_id AND question_id = p_question_id AND status = 'claimed';
$$;
ALTER FUNCTION public.complete_free_essay_grading(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.complete_free_essay_grading(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_free_essay_grading(uuid, uuid) TO service_role;

-- A provider failure must not use up the free grading.
CREATE OR REPLACE FUNCTION public.release_free_essay_grading(p_user_id uuid, p_question_id uuid)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
    DELETE FROM public.free_essay_gradings
    WHERE user_id = p_user_id AND question_id = p_question_id AND status = 'claimed';
$$;
ALTER FUNCTION public.release_free_essay_grading(uuid, uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.release_free_essay_grading(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_free_essay_grading(uuid, uuid) TO service_role;

-- ------------------------------------------------------------------------------
-- 6. Notifications: users may only mark their own as read (SEC-08 hardening)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_notification_update() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
    IF current_user IN ('authenticated', 'anon') AND NOT public.is_admin() AND (
           NEW.id IS DISTINCT FROM OLD.id
        OR NEW.user_id IS DISTINCT FROM OLD.user_id
        OR NEW.title IS DISTINCT FROM OLD.title
        OR NEW.message IS DISTINCT FROM OLD.message
        OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
        RAISE EXCEPTION 'Only is_read can be changed' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_notification_update() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guard_notification_update() TO authenticated;

DROP TRIGGER IF EXISTS trg_guard_notification_update ON public.notifications;
CREATE TRIGGER trg_guard_notification_update
    BEFORE UPDATE ON public.notifications
    FOR EACH ROW EXECUTE FUNCTION public.guard_notification_update();

-- ------------------------------------------------------------------------------
-- 7. Audit admin changes to sensitive tables (SEC-20 hardening)
-- ------------------------------------------------------------------------------
-- Only changes made by an admin are recorded (users' own profile edits, signup and
-- server-side writes are not admin actions).
CREATE OR REPLACE FUNCTION public.log_admin_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    IF public.is_admin() THEN
        INSERT INTO public.admin_audit_logs (admin_id, table_name, operation, row_id, old_data, new_data)
        VALUES (
            auth.uid(),
            TG_TABLE_NAME,
            TG_OP,
            CASE WHEN TG_OP = 'DELETE' THEN (to_jsonb(OLD)->>'id')::uuid ELSE (to_jsonb(NEW)->>'id')::uuid END,
            CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN to_jsonb(OLD) END,
            CASE WHEN TG_OP IN ('UPDATE', 'INSERT') THEN to_jsonb(NEW) END
        );
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$$;
ALTER FUNCTION public.log_admin_change() OWNER TO postgres;
REVOKE ALL ON FUNCTION public.log_admin_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_audit_admin_profiles ON public.profiles;
CREATE TRIGGER trg_audit_admin_profiles
    AFTER UPDATE OR DELETE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.log_admin_change();
DROP TRIGGER IF EXISTS trg_audit_admin_questions ON public.questions;
CREATE TRIGGER trg_audit_admin_questions
    AFTER INSERT OR UPDATE OR DELETE ON public.questions
    FOR EACH ROW EXECUTE FUNCTION public.log_admin_change();
DROP TRIGGER IF EXISTS trg_audit_admin_transactions ON public.transactions;
CREATE TRIGGER trg_audit_admin_transactions
    AFTER INSERT OR UPDATE OR DELETE ON public.transactions
    FOR EACH ROW EXECUTE FUNCTION public.log_admin_change();
DROP TRIGGER IF EXISTS trg_audit_admin_ip_blacklist ON public.ip_blacklist;
CREATE TRIGGER trg_audit_admin_ip_blacklist
    AFTER INSERT OR UPDATE OR DELETE ON public.ip_blacklist
    FOR EACH ROW EXECUTE FUNCTION public.log_admin_change();

-- ------------------------------------------------------------------------------
-- 8. No SECURITY DEFINER function is executable by anon or PUBLIC (SEC-06 hardening)
-- ------------------------------------------------------------------------------
-- Hosted Supabase grants EXECUTE on new functions to anon by default. Every definer
-- function in public is revoked here; is_admin() is granted back to anon because the
-- public "visible mock tests" and storage policies call it for anonymous visitors (it
-- returns false without a JWT). New functions need their own REVOKE.
DO $$
DECLARE f record;
BEGIN
    FOR f IN
        SELECT p.oid::regprocedure AS sig
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosecdef
    LOOP
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', f.sig);
    END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;

COMMIT;
