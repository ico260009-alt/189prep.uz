-- ==============================================================================
-- Rollback of supabase/migrations/016_student_data_fixes.sql
-- ==============================================================================
-- Returns a 016 database to the 015 schema (verified by tests/db/student_data_fixes.test.js).
-- Roll the API/web version back FIRST, then run this. Lost: stored AI essay grades.
-- ==============================================================================

BEGIN;

DROP TABLE public.essay_results;
DROP FUNCTION public.get_test_participant_counts();
DROP FUNCTION public.save_my_profile(text, text, text);
DROP FUNCTION public.get_my_question_texts(uuid[]);

COMMIT;
