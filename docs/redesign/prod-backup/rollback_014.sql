-- ==============================================================================
-- Rollback of supabase/migrations/014_student_data_fixes.sql
-- ==============================================================================
-- Returns a 014 database to the 013 schema (verified by tests/db/student_data_fixes.test.js).
-- Roll the API/web version back FIRST, then run this. Run it before rollback_013.sql.
--
-- Lost: notes on bookmarks, exam times and stored essay grades. If the production database
-- had bookmarks.note_text before 014, delete that line first.
-- ==============================================================================

BEGIN;

DROP TABLE public.essay_results;
DROP FUNCTION public.get_test_participant_counts();
DROP FUNCTION public.save_my_profile(text, text, text, text, date, time);
DROP FUNCTION public.get_my_question_texts(uuid[]);
ALTER TABLE public.profiles DROP COLUMN exam_time;
ALTER TABLE public.bookmarks DROP COLUMN note_text;

COMMIT;
