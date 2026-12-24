# Admin P0.1 (exam content integrity): rollout and rollback

Nothing here has been applied to production. P0 (`ADMIN-P0-ROLLOUT.md`, migration 011) comes first.
The current API and web version also needs migration 013: see `ADMIN-P0.2-ROLLOUT.md`.

## What changes for users

- An exam keeps the questions it started with: text, options, keys, order, points and scoring
  rules. Later edits reach new exams only, so a key corrected during an exam does not reach
  that exam. There is no re-grade function.
- **A DTM test starts only when it has exactly its declared number of approved, gradable
  questions, numbered 1 to N.** With 90 declared it also needs two different main subjects.
  Other systems need at least the declared number. The declared number is never changed.
- Results from before this version show the questions as they are now, with a notice that the
  original was not stored. Exams in progress during the migration are stored as they are at
  that moment, also with a notice.
- A question that students were given cannot be deleted, only archived. A test with results
  cannot be deleted, only hidden. Deleting an account still removes that person's data.
- Changing a question's type clears its answer key. A question without a usable key cannot
  be approved.
- When the database cannot be read, starting and submitting answer "try again" (503). The page
  repeats a submission by itself; the exam stays open and its answers stay saved.

## Before

1. **Check that `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are set in Vercel for
   Production and Preview.** There is no built-in project any more: without them the build
   stops and the API answers 503.
2. Run `docs/redesign/tools/preflight_012.sql` (read-only) after migration 011. It lists tests
   that will be renumbered, questions without a usable key, keys that disagree, and visible
   tests that will not start. Fix or hide those tests first.
3. Take a database backup. Choose a time with no exam in progress.

## Order

1. Apply `supabase/migrations/012_exam_content_integrity.sql`. It locks the exam tables for a
   moment. The previous API and web versions keep working with it.
2. Deploy the API and web together (a preview first). Do not deploy them before the migration:
   the new admin page leaves question numbers to the database.
3. Check on the deployment: start and submit an exam, open an old and a new result, edit a
   question, archive one, open an incomplete DTM test in the admin panel.

## Rollback

1. Roll the API and web back first.
2. Run `docs/redesign/prod-backup/rollback_012.sql`. Results stay. Stored papers move to the
   schema `exam_history_012`; applying 012 again takes them back. Archived questions become
   `rejected`. Question numbers stay as they are.
3. Run `rollback_011.sql` only after that.

With 011 the old behaviour is back: past results follow edits, and incomplete DTM exams start.
