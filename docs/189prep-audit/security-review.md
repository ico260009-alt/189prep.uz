# Security review of the exam system (before changes)

Scope: exam endpoints in `server.js`, `lib/scoring.js`, exam functions and RLS in
migrations 001–008, `ExamLayout.jsx`, `App.jsx`. Rules: `docs/security-audit/RULES-OF-ENGAGEMENT.md`.
Earlier full audit: `docs/security-audit/` and remediation `docs/security-remediation/`.

| # | Area | Status before this work | Evidence |
| --- | --- | --- | --- |
| S1 | Answer-key confidentiality during an exam | Good: explicit column list in `/api/get-exam-questions`; `get_practice_questions` returns no key columns | `server.js` get-exam-questions |
| S2 | Server-side scoring | Good: keys loaded with the service role, graded in `lib/scoring.js` | submit-exam |
| S3 | Attempt ownership | Good: `session.user_id !== req.user.id` → 403/400 on every session endpoint | server.js |
| S4 | Duplicate submission | Good: `finalize_exam_submission` updates only `in_progress` rows in one transaction; tested concurrently | `tests/db/submission.test.js` |
| S5 | Remaining time trusted from the client | **Weak**: not exploitable for score (server deadline + 60 s grace), but the client's clock decides when the student is warned and when auto-submit fires | ExamLayout timer |
| S6 | Pause | **Weak**: client-only; harmless to integrity (server deadline unchanged) but turns into lost work | ExamLayout |
| S7 | Legacy client-authored score insert (`processPendingExamSubmit`) | Not exploitable (RLS has no insert policy on `test_sessions`), but it is code that *tries* to write a client score | `App.jsx` |
| S8 | Submit body | `answers` object of arbitrary size within the 100 kB body limit; values not validated per question type | submit-exam |
| S9 | `timeSpentSecs` sent by the client | Ignored by the server (good); the results page shows the client value | ExamLayout |

## Requirements for the new work (checked in the final report)

1. New tables: RLS on, owner read only, no client write policy.
2. New functions: `SECURITY DEFINER`, `SET search_path = public`, `EXECUTE` only for
   `service_role`; ownership re-checked inside the function.
3. No answer key, tolerance or explanation in any pre-submission response.
4. Server validates answer shape and size per type; batch size limited; dedicated
   rate limit on autosave.
5. Deadline, pause allowance and status decided in SQL with `now()` of the database.
6. Remove S7.
