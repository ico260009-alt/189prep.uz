# Exam engine: production migration and deployment

**Status: nothing on this page has been run against production.** Every step that touches
the production Supabase project or Vercel needs the owner's explicit approval first
(`RULES-OF-ENGAGEMENT.md`, and the `ask` rules in `.claude/settings.json`).

## What ships

| Part | Change |
|---|---|
| Database | `supabase/migrations/009_exam_engine.sql`: one new table (`exam_session_answers`), new nullable columns, new constraints, 16 new functions (one of them the trigger function of the new `enforce_session_lifecycle` trigger), a redefined `check_practice_answer` with the same signature |
| API | `server.js` + `lib/examApi.js`, `lib/examEngine.js`, `lib/scoring.js` (Vercel function `api/index.js`) |
| Frontend | Exam page, results history, review page, admin editors (Vite build) |

No existing row is changed by the migration. `tests/db/prod_rehearsal_009.test.js` shows this on a
production-shaped database: checksums of every pre-009 column of every table are identical
before and after.

## Order: migration first, then the code

Both orders are safe, but migration first is better:

- **Migration first (recommended).** The API in production today only calls
  `create_exam_session`, `finalize_exam_submission` and `check_practice_answer`. 009 leaves the first two
  as they are and keeps the third's behaviour for existing question types. The rehearsal test runs
  today's start and submit calls against a 009 database and they pass. Sessions left
  running under the old system (production had 28 on 2026-12-19, all long expired, none with
  autosaved answers) are left exactly as they are: the expiry sweep only grades sessions that have
  at least one autosaved answer, so no student gets 0-point "timeout" results added to their history.
- **Code first.** The new API detects the missing functions and falls back to the old
  submit path (`legacyFinalize`, tested in `tests/api/server.test.js`). Until the migration is applied,
  autosave and pause return 503. The save indicator shows an error, the answers are kept in the
  browser, and they are sent with the submit, so they are still graded.

## Steps

1. **Review and merge.** Open a pull request from `claude/charming-tesla-u7yv9a` and have a person review
   it. Do not merge it yet if you want the migration to land first.
2. **Back up (approval needed, read-only).** Follow the format of the 007/008 record in
   `docs/redesign/prod-backup/README.md`:
   - record row checksums of `profiles`, `test_sessions`, `attempts`, `questions`, `mock_tests` and `bookmarks`;
   - export production's current `check_practice_answer` definition and the privileges on the
     public functions into `docs/redesign/prod-backup/`.
   `rollback_009.sql` restores privileges as a plain Postgres has them. As with 007/008, generate a
   production rollback that uses production's own privilege list
   (see `gen_prod_rollback_007_008.mjs`).
3. **Apply 009 (approval needed).** Use the Supabase migration tool or `supabase db push` on the
   production project. The migration runs in one transaction. `ALTER TABLE … ADD CONSTRAINT` on
   `questions` and `test_sessions` takes a short exclusive lock while it checks existing rows. At the
   size last recorded (2026-12-18: 497 questions, 94 sessions) this takes well under a second, but
   run it outside exam hours.
4. **Verify the migration (read-only).**
   - The checksums from step 2 are unchanged.
   - `select count(*) from exam_session_answers` returns 0.
   - The 16 new functions exist and `anon`/`authenticated` cannot execute them:
     `has_function_privilege('authenticated', 'public.save_exam_answers(uuid,uuid,jsonb,integer)', 'EXECUTE')` is false.
   - Supabase advisors report no new security warnings.
5. **Deploy the code.** Merge the pull request so Vercel builds it. Check the preview deployment first.
   It uses the same production database, so test only with a test account.
6. **Smoke test with a test account.** Start a short test exam, answer and refresh (the answers come
   back), pause and resume, submit, open "Natijalarim" and then the review. Do not use real students' accounts.

## Rollback

1. Roll the application back first (Vercel instant rollback to the previous production deployment).
2. Then run the production rollback file from step 2 in the SQL editor. It is one transaction.
   - It is **refused** while any question uses `true_false`, `numeric` or `multi_select`. Change or
     delete those questions first.
   - **Lost on rollback:** answers saved for exams still in progress (`exam_session_answers`), pause
     counters, submit reasons and summary columns, `attempts.session_id`, `mock_tests.scoring_config`,
     `questions.answer_tolerance`. Scores and attempts of submitted exams are kept: `tests/db/prod_rehearsal_009.test.js`
     and `tests/db/rollback009.test.js` check this.

## Configuration

There are no new environment variables. The autosave limiter uses the existing Redis store when one is
configured (`rateLimitStore('examsave')`) and memory otherwise.
