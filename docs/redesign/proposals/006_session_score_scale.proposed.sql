-- PROPOSED migration (not applied, not in supabase/migrations/). Needs approval.
-- See docs/redesign/decisions.md, item 2 (Milliy sertifikat scoring).
--
-- Goal: keep every historical result exactly as stored, and add the information needed to
-- show Milliy sertifikat results on the 75-point scale everywhere (not only on the results
-- page right after the exam).
--
-- Rules:
--   * test_sessions.score is NEVER modified. It keeps meaning "raw points earned".
--   * New nullable columns describe the scale. Old rows get them from a backfill that is
--     marked as such; new rows get them at submission time.
--   * Readers use the scaled value when present and fall back to score, so old clients and
--     old rows keep working.

BEGIN;

ALTER TABLE public.test_sessions
    ADD COLUMN IF NOT EXISTS max_score      numeric,        -- raw maximum of the auto-graded part
    ADD COLUMN IF NOT EXISTS scaled_score   numeric,        -- value to display (e.g. 0-75)
    ADD COLUMN IF NOT EXISTS score_scale    text,           -- 'raw' | 'milliy75_linear'
    ADD COLUMN IF NOT EXISTS score_source   text;           -- 'submit' | 'backfill_current_questions'

ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS test_sessions_score_scale_check;
ALTER TABLE public.test_sessions ADD CONSTRAINT test_sessions_score_scale_check
    CHECK (score_scale IS NULL OR score_scale IN ('raw', 'milliy75_linear'));

-- Backfill completed Milliy sertifikat exam sessions only. The maximum is computed from the
-- test's CURRENT questions (non-essay points), the same way /api/submit-exam computes it.
-- If questions were edited after a session, the backfilled maximum can differ from the one
-- the student saw; score_source records that this value is a reconstruction.
WITH maxes AS (
    SELECT q.test_id, sum(coalesce(q.points, 1)) AS max_points
      FROM public.questions q
     WHERE coalesce(q.question_type, 'mcq') <> 'essay'
     GROUP BY q.test_id
)
UPDATE public.test_sessions s
   SET max_score    = m.max_points,
       scaled_score = least(75, greatest(0, round((s.score / m.max_points) * 75, 1))),
       score_scale  = 'milliy75_linear',
       score_source = 'backfill_current_questions'
  FROM public.mock_tests t, maxes m
 WHERE s.test_id = t.id
   AND m.test_id = t.id
   AND t.exam_system = 'milliy_sertifikat'
   AND s.status = 'completed'
   AND s.score IS NOT NULL
   AND m.max_points > 0
   AND s.scaled_score IS NULL;          -- idempotent: never overwrite

-- One place to read a display score from.
CREATE OR REPLACE VIEW public.test_session_display_scores
WITH (security_invoker = true) AS
SELECT s.id, s.user_id, s.test_id, s.completed_at,
       s.score                               AS raw_score,
       s.max_score,
       coalesce(s.scaled_score, s.score)     AS display_score,
       coalesce(s.score_scale, 'raw')        AS score_scale,
       s.score_source
  FROM public.test_sessions s;

GRANT SELECT ON public.test_session_display_scores TO authenticated;

COMMIT;

-- Rollback (data-safe: drops only the added columns and view; score is untouched):
--   DROP VIEW IF EXISTS public.test_session_display_scores;
--   ALTER TABLE public.test_sessions DROP CONSTRAINT IF EXISTS test_sessions_score_scale_check,
--     DROP COLUMN IF EXISTS score_source, DROP COLUMN IF EXISTS score_scale,
--     DROP COLUMN IF EXISTS scaled_score, DROP COLUMN IF EXISTS max_score;
