# Exam engine: performance review

All figures were measured locally on 2026-12-19. None come from production.

## Frontend bundle (`vite build`, gzip)

| Chunk | Before (`47a7795`) | After | Loaded |
|---|---|---|---|
| `index` (app shell) | 145.27 kB | 145.25 kB | always |
| `ExamLayout` | 8.45 kB | 11.51 kB (+3.06) | lazily, on `/exam` |
| `Exam.css` | 2.06 kB | 2.25 kB | lazily, on `/exam` |
| `ResultsView` (new "Natijalarim") | — | 2.99 kB | lazily, on that tab |
| `ExamReviewPage` (new `/results/:id`) | — | 0.65 kB | lazily |
| `WorkspaceLayout` | 3.33 kB | 3.49 kB | after sign-in |

The app shell did not grow. Everything new loads only on the page that uses it. The
results chart reuses `recharts`, which the progress view already loads.

## Requests per action

| Action | Requests |
|---|---|
| Open an exam | `start-exam` + `get-exam-questions` (2, as before) |
| Answer questions | One `exam/save` 800 ms after the last change, carrying every change since the previous save, so continuous typing sends nothing until the user pauses. The rate cannot exceed one per 800 ms (75/min); the server limit is 120/min per user |
| Refresh / return to the tab | 1 `exam/state` (clock resync and recovery) |
| Pause / resume | 1 each |
| Submit | 1 `submit-exam` (as before) |
| Open history | `finalize-expired` + 2 Supabase selects (completed list, unfinished exams) |
| Review an old attempt | 1 `exam/review` |

A save on the server costs one session read and one RPC. Question metadata for validation is
cached for 60 s per test (`loadQuestionMeta`), so the questions table is not read on every
save. Answer keys are loaded only to grade.

## Database cost

Measured on a local PostgreSQL 16 cluster with the full migration chain applied. The data:
2 000 users, 100 000 completed sessions and a 90-question test. Each figure is the mean of N
calls made inside one PL/pgSQL loop, so it is the cost in the database, without network or
PostgREST time.

| Operation | N | Mean |
|---|---|---|
| `save_exam_answers`, 1 item | 500 | 0.35 ms |
| `save_exam_answers`, 90 items | 50 | 0.99 ms |
| `exam_session_state` | 500 | 0.18 ms |
| `list_expired_exam_sessions` | 500 | 0.10 ms |
| insert session + `finalize_exam_session` with 90 attempts | 50 | 2.06 ms |

Query plans (EXPLAIN ANALYZE, same data):

- History list (`test_sessions` by user and `status = 'completed'`, newest 50): bitmap scan on
  the existing `idx_test_sessions_user_id_status`, 0.38 ms.
- Review (`attempts` by `session_id`): uses the new partial index `idx_attempts_session_id`, 0.10 ms.
- `exam_session_answers` is read and written by its primary key `(session_id, question_id)`.

Write amplification: one row per answered question per session in `exam_session_answers`,
updated in place. Rows stay after completion, because review uses them for time spent and
flags. A 90-question exam stores at most 90 small rows.

## Serverless limits

`/api/start-exam`, `/api/get-exam-questions` and `/api/exam/finalize-expired` can grade
expired sessions inline, up to 20 per call. They are on the long-running path list in
`server.js`, which gives them the long request timeout. Function `maxDuration` is 60 s
(`vercel.json`). Grading 20 sessions needs about 40 DB calls. A written A-Level question can
also need a call to the AI grader, so a user with many expired A-Level papers is the slowest case.

## Not measured

- End-to-end latency through Vercel and Supabase (PostgREST, network). This needs a preview deployment.
- Real-device performance. The browser runs used desktop Chromium and its mobile emulation (390×844).
