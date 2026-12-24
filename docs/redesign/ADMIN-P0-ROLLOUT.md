# Admin P0 fixes: rollout and rollback

Nothing here has been applied to production.

## What changes for users

- Only questions with status `approved` or `published` are served and graded. A test whose
  unapproved questions leave it below its declared `question_count` cannot be started
  ("Test hali tayyor emas"). Exams already in progress keep the questions they began with.
- Finished results are not re-graded.
- Written-answer key `5,6` (no space) now means the number 5.6. Write a list as `5, 6`.
- Exam papers are opened through `/api/exam/pdf`, which gives a 60 second link to the owner
  of a running exam session.

## Order

1. Review the pending questions of the visible test that has none approved, or hide it.
   After step 3 students cannot start it.
2. Take a database backup. Choose a time with no exam in progress.
3. Apply `supabase/migrations/011_admin_content_integrity.sql`. It also creates the private
   storage bucket `exam-pdfs` and its admin-only policy; no dashboard setting is needed.
   The previous web and API versions keep working with it.
4. Deploy the API and web together (a preview first).
5. Check on the deployment: an admin import, an exam with a PDF, Reports, Audit log,
   Notifications.
6. Papers attached earlier are still in public buckets. List them, then move them:
   `node docs/redesign/tools/move_exam_pdfs.mjs` (dry run), then `--apply`. Once the exams
   open correctly, take the public files away. Save the printed list: it holds the old
   addresses. Anyone who already has a public address can use it until the file is removed.

## Rollback

1. Roll the API and web back first.
2. The old web version needs a public address in `mock_tests.pdf_url`. If papers were moved
   or attached to `exam-pdfs`, put the old addresses back from the saved list (upload the
   public file again if it was removed). `rollback_011.sql` refuses to run while a test
   points into `exam-pdfs`.
3. Run `docs/redesign/prod-backup/rollback_011.sql`. It restores the previous functions and
   drops the pinned question lists. The bucket and its files stay, private.
