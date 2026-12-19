# Exam engine: security review

Scope: the diff `47a7795..HEAD` on branch `claude/charming-tesla-u7yv9a` (migration 009,
`lib/examApi.js`, `lib/examEngine.js`, `lib/scoring.js`, the `server.js` exam routes, the exam
UI and admin changes). Method: a differential review following
[`docs/security-audit/RULES-OF-ENGAGEMENT.md`](../security-audit/RULES-OF-ENGAGEMENT.md).
Everything ran against local code, a local PostgreSQL 16 cluster and the in-memory Supabase
fake. Nothing was run against production, the production Supabase project or Vercel.

## Result

No confirmed vulnerability in the change. Two design residual risks are recorded below
(R-1, R-2), both Low. No High or Critical finding, so no `fp-check` was needed.

Secret scan: `gitleaks git --redact` over the 7 new commits: **no leaks found**
(~330 KB scanned).

## Controls checked

Each control below is verified by a test. Each row names the test file that fails if the control is removed.

| # | Control | How it is enforced | Evidence |
|---|---|---|---|
| C-1 | Score never comes from the browser | `/api/submit-exam` ignores any score field; grading uses `lib/scoring.js` with keys loaded server-side; `finalize_exam_session` stores the result | API "saved answers and the submitted answers are merged and graded on the server"; `tests/api/server.test.js` |
| C-2 | Ownership | `ownSession` compares `session.user_id` with the token's user; every SQL function re-checks `p_user_id` (`Invalid session`) | DB "another user cannot save into the session", "another user cannot finalize…"; API "another user cannot load my questions", "no saving … into someone else’s session" |
| C-3 | Remaining time | The deadline is `test_sessions.expires_at`; only `resume_exam_session` moves it, by the time actually paused, capped at 300 s across ≤ 2 pauses; while paused the deadline is computed, not stored | DB "pause stops saves; resume moves the deadline…", "at most two pauses per session", "a pause longer than the 300 s allowance ends by itself…" |
| C-4 | Submission status | `finalize_exam_session` locks the row (`FOR UPDATE`), refuses non-`in_progress` sessions, and decides `manual` vs `timeout` from the server clock; the client cannot choose the reason | DB "two concurrent submissions: exactly one wins", "manual after deadline + grace is refused; timeout is then accepted…", "timeout before the deadline is refused" |
| C-5 | Terminal states | Trigger `enforce_session_lifecycle`: no transition out of `completed`/`abandoned`; a completed score can only be changed by `postgres`/`service_role` (an admin JWT cannot) | DB "completed and abandoned are terminal", "an admin through the API cannot change a completed score; the service role can" |
| C-6 | Answer-key confidentiality | `get-exam-questions` selects an explicit column list without `correct_*`/`explanation_*`; `/api/exam/state` and `/save` return no keys; review requires `status = 'completed'`; practice sessions keep sealed keys withheld (`withholdSealedKeys`, fails closed) | API "start returns the server state; questions come without answer keys…", "owner sees statuses…; others and unfinished sessions are refused", "a custom test keeps sealed answer keys withheld in review" |
| C-7 | Privileges | New functions are `SECURITY DEFINER`, owned by `postgres`, `search_path = public`, `EXECUTE` revoked from `PUBLIC, anon, authenticated` and granted to `service_role` only. `exam_session_answers` has `FORCE ROW LEVEL SECURITY`; clients may only `SELECT` their own rows; no client write privilege | DB "end-user roles cannot execute the new functions", "students read only their own saved answers and cannot write them" |
| C-8 | Input limits | Saves: ≤ 200 items, per-type normalisation and length limits (written 2 000, essay 20 000, numeric 64 chars, multi-select ≤ 50 indexes), question must belong to the session. Submit: `answers` must be an object, ≤ 500 keys, each value normalised the same way; unknown ids (including `__proto__`) are dropped | unit `tests/unit/exam-engine.test.js`; DB "malformed items and oversized batches are refused"; API "invalid answers, unknown questions and malformed batches are refused" |
| C-9 | Replay / ordering | `client_seq` must be newer than the stored one; duplicate ids in one batch are collapsed | DB "an older or equal client_seq never overwrites a newer answer", "a batch repeating a question keeps its newest entry…"; API "an older request arriving late does not overwrite a newer answer" |
| C-10 | Rate limiting | `saveLimiter` 120/min per user id (Redis store when configured); other exam routes use `apiLimiter` 60/min | `server.js:197`; API "autosave is rate limited per user" |
| C-11 | Resource bound on expiry sweep | `list_expired_exam_sessions` returns at most 20 sessions per call, only the caller's | `009_exam_engine.sql` (`LIMIT 20`); API "finalize-expired grades only the caller’s expired sessions" |
| C-12 | Suspended accounts | `requireActiveAccount` on every exam route; SQL functions also refuse suspended users | DB "completed, abandoned and suspended sessions refuse saves" |
| C-13 | Existing RLS not weakened | The migration adds policies only to the new table; no existing policy is dropped or widened | `git diff 47a7795 -- supabase/` |

## Variant analysis

Other places with the same patterns were also checked:

- **Other writers of `test_sessions`.** The client never writes the table (`grep` in `src/`
  finds no `update/insert/upsert/delete` on it). The only server update outside SQL
  functions is the legacy fallback in `lib/examApi.js:165`, which is conditioned on
  `status = 'in_progress'`, the owner and the deadline, so it cannot hit the trigger or reopen a session.
- **Aggregates that counted unfinished sessions.** Dashboard, progress, mocks and workspace
  statistics counted `in_progress` sessions with a null score as attempts. They are now filtered
  to `status = 'completed'` (correctness fix, no security impact).
- **Endpoints returning question rows.** `get-exam-questions`, practice question fetches and
  the review route were checked for `select('*')` reaching the client before completion.
  Only grading code uses `select('*')`, and its result is not sent before completion.
- **Client-side scoring.** The old `processPendingExamSubmit` path (score computed in the
  browser and replayed later) was removed from `App.jsx`. No client code computes a score.

## Residual risks (by design, Low)

**R-1: answers can change during the 60 s submit grace.** A manual submit that arrives up
to 60 s after the deadline is accepted with the answers in its body (the grace existed
before this change, in migration 004, for network delay). A user who changes the client
could therefore answer for up to 60 s after the timer shows 0.
CVSS v4.0: `AV:N/AC:L/AT:N/PR:L/UI:N/VC:N/VI:L/VA:N/SC:N/SI:N/SA:N` (Low).
Possible hardening, not done because it changes accepted behaviour: after the deadline,
accept from the request only answers whose autosave `seq` predates the deadline.

**R-2: practice-session timer is client-side.** Custom tests (practice sessions) keep the old
client timer stored in the progress cache. They are self-study only and their score
is not ranked. Exam sessions are server-timed.

## Not covered

- Real PostgREST/GoTrue behaviour. The API and browser suites use an in-memory fake; the SQL is
  tested on real PostgreSQL 16 with the migration chain.
- Production configuration (Supabase advisors, Vercel headers). Reading these needs per-session
  approval under the rules of engagement and was not requested.
