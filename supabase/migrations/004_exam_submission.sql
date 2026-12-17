-- ==============================================================================
-- 004 — Atomic exam submission (pre-redesign exam-integrity fixes)
-- ==============================================================================
-- POST /api/submit-exam used to (1) mark the session completed, (2) separately write the
-- score and (3) insert attempts, ignoring the errors of (2) and (3). A failure after step 1
-- left a "completed" session with no score/attempts that could never be resubmitted.
-- It also required expires_at > now(), which:
--   - rejected every custom-test (practice-type) submission, because those sessions have
--     no expires_at at all (NULL > now() is never true), and
--   - rejected timer auto-submits that arrived a moment after the deadline.
--
-- finalize_exam_submission() does all three writes in one transaction, accepts sessions
-- without an expiry, and allows a short grace period (default 60 s) for in-flight
-- auto-submits. It is callable ONLY by the service role (the Express server), after the
-- server has graded the answers against the answer key itself.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.finalize_exam_submission(
    p_session_id uuid,
    p_user_id uuid,
    p_score numeric,
    p_attempts jsonb,
    p_grace_seconds integer DEFAULT 60
)
RETURNS integer   -- number of attempt rows written
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
    v_session public.test_sessions%ROWTYPE;
    v_count integer;
BEGIN
    IF p_grace_seconds IS NULL OR p_grace_seconds < 0 OR p_grace_seconds > 600 THEN
        RAISE EXCEPTION 'Invalid grace period';
    END IF;

    UPDATE public.test_sessions
    SET status = 'completed', completed_at = now(), score = p_score
    WHERE id = p_session_id
      AND user_id = p_user_id
      AND status = 'in_progress'
      AND (expires_at IS NULL OR expires_at + make_interval(secs => p_grace_seconds) > now())
    RETURNING * INTO v_session;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid, expired, or already submitted session';
    END IF;

    INSERT INTO public.attempts (user_id, test_id, question_id, user_answer, is_correct, points_earned)
    SELECT p_user_id,
           coalesce(a.test_id, v_session.test_id),
           a.question_id,
           a.user_answer,
           coalesce(a.is_correct, false),
           coalesce(a.points_earned, 0)
    FROM jsonb_to_recordset(coalesce(p_attempts, '[]'::jsonb))
         AS a(test_id uuid, question_id uuid, user_answer text, is_correct boolean, points_earned numeric);

    GET DIAGNOSTICS v_count = ROW_COUNT;
    RETURN v_count;
END;
$$;
ALTER FUNCTION public.finalize_exam_submission(uuid, uuid, numeric, jsonb, integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.finalize_exam_submission(uuid, uuid, numeric, jsonb, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_exam_submission(uuid, uuid, numeric, jsonb, integer) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_exam_submission(uuid, uuid, numeric, jsonb, integer) TO service_role;

COMMIT;
