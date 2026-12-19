# 189Prep exam engine

The exam engine replaces the client-driven mock exam with a server-authoritative one. The
design comes from the roadmap in
[`docs/competitor-analysis/technical-recommendations.md`](../competitor-analysis/technical-recommendations.md)
(items EX-01 to EX-15). The audit that motivated it is in [`docs/189prep-audit/`](../189prep-audit/).

| Document | Contents |
|---|---|
| [deployment.md](deployment.md) | How to apply migration 009 and ship the API and frontend, rollback |
| [security-review.md](security-review.md) | Differential security review of the change, findings, residual risks |
| [performance-review.md](performance-review.md) | Bundle sizes, requests per action, database cost |
| [FINAL-REPORT.md](FINAL-REPORT.md) | Implemented / tested / deployed, ratings, limitations |
| [e2e-results.txt](e2e-results.txt) | Raw output of the last browser run (53 checks) |
| [screenshots/](screenshots/) | Desktop and mobile screenshots taken by the e2e run |

## What the browser decides, and what it does not

The browser decides nothing that counts. The server and database own:

| Concern | Owner | Where |
|---|---|---|
| Who owns a session | API (`ownSession`) and every SQL function (`p_user_id` check) | `lib/examApi.js`, `009_exam_engine.sql` |
| Deadline and remaining time | `test_sessions.expires_at`, moved only by a server-side pause | `exam_session_state`, `pause/resume_exam_session` |
| Whether an answer is still accepted | `save_exam_answers`: status, pause, deadline + 10 s | `009_exam_engine.sql` |
| Score, partial credit, negative marking | `lib/scoring.js` on the server; answer keys never leave the server before submission | `gradeSubmission` |
| Submission status and reason | `finalize_exam_session` (row lock, terminal states) | `009_exam_engine.sql` |
| Expiry | Expired sessions are graded from saved answers (`submit_reason = 'timeout'`) | `finalizeExpiredFor` |

The client shows a countdown computed as `deadline − (Date.now() + offset)`, where the
offset comes from `serverNow` in each response. Its only job is display. If the client
clock is wrong or the tab sleeps, the server still closes the exam at the same moment.

## Lifecycle

```
            start-exam                      submit (manual, ≤ deadline + 60 s)
  (none) ─────────────▶ in_progress ───────────────────────────────▶ completed
                         │   ▲   │          finalize-expired / any exam call after deadline
                  pause  │   │   └────────────────────────────────▶ completed (timeout)
                         ▼   │ resume (or the 300 s allowance runs out)
                       in_progress + paused_at
                         │
                         └── abandon ─────────────────────────────▶ abandoned
```

`completed` and `abandoned` are terminal. A BEFORE UPDATE trigger
(`enforce_session_lifecycle`) refuses any other transition out of them. It also refuses any
change to a completed session's score, owner, test or max score by any role except
`postgres`/`service_role`, so the admin dashboard cannot change a result either.

## API

All routes are `POST`, need a bearer token, are rate limited, and refuse suspended
accounts. Bodies carry `sessionId` (UUID).

| Route | Purpose |
|---|---|
| `/api/start-exam` | Grades the caller's expired sessions, resumes a paused session of the same test, or creates one. Returns `state` |
| `/api/get-exam-questions` | Questions without answer keys, `state`, saved answers. 409 `completed` if the session has ended |
| `/api/exam/state` | State and saved answers (refresh recovery, clock resync) |
| `/api/exam/save` | Batch of `{questionId, answer, flagged, timeSpentMs, seq}`. Older `seq` values are ignored. Limit 120 requests/min per user |
| `/api/exam/pause`, `/resume` | Server pause: 2 per session, 300 s in total |
| `/api/exam/abandon` | Leave without a result |
| `/api/exam/finalize-expired` | Grades the caller's expired sessions (up to 20) |
| `/api/submit-exam` | Grades saved answers merged with the request's answers. Idempotent: a repeat returns `alreadySubmitted: true` and the stored score |
| `/api/exam/review` | Full review of a completed session, any time later |

## Question types

`mcq`, `matching`, `written`, `essay`, `multipart_ab` (existing) and the new types
`true_false`, `numeric` (with `answer_tolerance`; `3,5` is read as 3.5) and
`multi_select` (key is a JSON array of option indexes; strict or partial credit per test).
The renderer registry is `src/components/exam/questionTypes/QuestionInput.jsx`. Adding a type
takes a renderer there, a branch in `normalizeAnswer` (`lib/examEngine.js`) and in
`gradeQuestion` (`lib/scoring.js`), the SQL type constraint and practice checker, and the admin
editor case.

Scoring options per test (`mock_tests.scoring_config`):
`{"multiSelect": "partial" | "strict", "negativeMarking": 0..1}`. Negative marking applies
to single-answer choice questions only, and the total is floored at 0. Tests without a config
score exactly as before.

## Running the tests

```bash
npm test                      # unit + API + DB (needs PostgreSQL 16 binaries for the DB suite)
npm run lint
python3 tests/e2e/exam_engine.py   # starts the real API on :3001 against an in-memory Supabase fake, and Vite
```

The browser suite contacts nothing real: `tests/e2e/exam_stack.mjs` runs `server.js` against
`tests/api/fakeSupabase.js` with seeded test students and a 5-question test exam.
