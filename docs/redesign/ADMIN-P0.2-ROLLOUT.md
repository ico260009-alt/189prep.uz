# Admin P0.2 (final grading integrity): rollout and rollback

Nothing here has been applied to production. Migrations 011 (`ADMIN-P0-ROLLOUT.md`) and 012
(`ADMIN-P0.1-ROLLOUT.md`) come first.

## Rules from this version on

**Numbers in keys and answers** (`shared/writtenAnswer.js`, the same in migration 013)

- A comma between two digits is a decimal comma: `3,5` = `3.5`. Spaces group thousands: `1 250`.
- `1,250` can mean 1250 or 1.25. Such a key cannot be approved, and an approved question that has
  one does not count for new exams until an admin writes `1250` or `1.25`. The key itself is never
  changed automatically. In a paper handed out before the correction, both readings are right.
- `1,250,000` and `1,250.5` can only be grouped, so they are accepted as they are.
- Commas followed by a space list several accepted answers: `5, 6`. `5,6` is 5.6.
- A numeric answer is right when |answer - key| <= tolerance, calculated exactly, limit included.

**Content of an approved question**: text (or an image, or the exam's PDF), at least two options,
no blank option, no two options that say the same, a usable key. Options are compared as written:
`1/2` and `0.5` are two options. Not required: option texts in an exam with a PDF paper; text and
options that are all in the image; option texts of matching questions. A question that breaks a
rule can be saved as a draft.

**Which paper an exam uses** (`test_sessions.content_state`)

| Value | Meaning | If the stored paper cannot be read |
|---|---|---|
| `stored` | Stored when the exam started | "Try again" (503). Never the current questions |
| `stored_late` | Was running during migration 012 | The same |
| `legacy` | From before 012, original not known | Has none: current questions, and the result says so |

A session whose stored paper is really lost stays open and ungraded until someone decides about it.

**Practice** checks every type except essays, and has no half points.

## Before

1. Run `docs/redesign/tools/preflight_012.sql` (read-only; on a database with 011, also later).
   It covers 012 and 013: questions that must be corrected, with the reason, and every visible exam
   that will then refuse to start. Correct or hide those first.
2. Take a database backup. **Choose a time with no exam in progress**: between the migration and the
   deployment, the old API can still finish an exam from its stored paper, but it falls back to the
   current questions if that paper cannot be read.

## Order

1. Apply 012 if it is not there yet, then `supabase/migrations/013_final_grading_integrity.sql`.
2. Deploy the API and web together (a preview first). **Never before 013**: without
   `content_state` this API shows and grades no exam at all.
3. Check on the deployment: start and submit an exam; open an old and a new result; practise a
   numeric question; try to approve a key `1,250` and a question with two equal options.

Do not run 012 again after 013 without running 013 after it: 012 would put its older functions back.

`docs/redesign/tools/move_exam_pdfs.mjs` can run while exams are open: a running exam finds its own
PDF at the new address.

## Rollback

1. Roll the API and web back first.
2. Run `docs/redesign/prod-backup/rollback_013.sql`. Results and papers stay. What 013 could not
   work out again goes to the schema `exam_history_013`; applying 013 again takes it back.
3. To go further: `rollback_012.sql`, then `rollback_011.sql`. Each refuses to run while the later
   one is still applied.

With 012 the old behaviour is back: a paper that cannot be read is replaced by the current
questions, `1,250` and `1,251` are read differently, and incomplete questions count for exams.
