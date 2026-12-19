# Technical recommendations and implementation roadmap

Inputs: [competitor-feature-matrix.md](competitor-feature-matrix.md) and the 189Prep audit
in [../189prep-audit/](../189prep-audit/). Everything here is an original design that
builds on 189Prep's existing architecture (Express API with the Supabase service role,
SECURITY DEFINER functions, RLS, React/Vite). It reuses no competitor code.

## Principles

1. **The server decides** time, ownership, answer validity, score and status. The
   browser only displays them and caches unsent work.
2. **No duplicate engines.** Extend `test_sessions`, `attempts`, `lib/scoring.js` and
   `ExamLayout`; do not build a parallel exam system.
3. **Backward compatible.** Existing sessions, attempts and history stay valid; old
   functions stay in place so the API can be rolled back independently of the database.
4. **Every database change is reversible** (`docs/redesign/prod-backup/rollback_009.sql`)
   and tested on PostgreSQL 16.

## Lifecycle (state machine)

| Product state | Where it lives |
| --- | --- |
| Created / Available | `mock_tests` row, published (`is_hidden = false`) and inside `available_from`…`available_until` |
| Started, In progress | `test_sessions.status = 'in_progress'`, `paused_at IS NULL` |
| Paused | `in_progress` with `paused_at` set (allowance-limited) |
| Expired | `in_progress` whose effective deadline + grace has passed (derived, never stored); the next server touch grades it |
| Submitted → Graded | One transaction: `status = 'completed'`, `submit_reason` ∈ {`manual`, `timeout`}, score, attempts |
| Abandoned | `status = 'abandoned'` (student exited, or started another exam) |

Allowed transitions, enforced by a trigger: `in_progress → completed | abandoned`.
`completed` and `abandoned` are terminal. A completed score cannot be changed by an
end-user role.

## Roadmap

| ID | Priority | Item | Design |
| --- | --- | --- | --- |
| EX-01 | P0 | Server-authoritative time | Every exam response carries `expiresAt`, `serverNow`, pause state. Client countdown = `expiresAt − (Date.now() + offset)`, where offset = `serverNow − receivedAt`. Re-synced on focus/visibility and after every save |
| EX-02 | P0 | Server pause | `pause_exam_session` / `resume_exam_session`: at most 2 pauses and 300 s in total per session (the existing rule, now enforced). Resume extends `expires_at` by the time actually paused, capped by the allowance. A pause that outlives the allowance resumes itself (the deadline is computed, not stored, while paused). Answers are rejected while paused |
| EX-03 | P0 | Server autosave | Table `exam_session_answers (session_id, question_id) → answer jsonb, flagged, time_spent_ms, client_seq`. `save_exam_answers` upserts a batch only where the incoming `client_seq` is newer, after checking ownership, status, pause, deadline (+10 s), and that the question belongs to the session. Client debounces 800 ms, retries with back-off, keeps a local copy until acknowledged |
| EX-04 | P0 | Expired sessions are graded | `POST /api/start-exam`, `/api/exam/state`, `/api/get-exam-questions`, `/api/submit-exam` and `/api/exam/finalize-expired` grade any of the user's expired sessions from their saved answers (`submit_reason = 'timeout'`). A late submit is graded from what was saved by the deadline instead of being rejected |
| EX-05 | P1 | Lifecycle enforcement | BEFORE UPDATE trigger on `test_sessions` |
| EX-06 | P1 | Idempotent submit | If the session is already `completed` and owned by the caller, `/api/submit-exam` returns the stored review with `alreadySubmitted: true` |
| EX-07 | P0 | Persistent review | `POST /api/exam/review`: owner + completed only; built from `attempts.session_id` (new column) and current question rows; legacy sessions fall back to attempts in the session's time window. Statuses `correct`, `partial`, `incorrect`, `unanswered`; explanations; sealed keys stay withheld for practice sessions |
| EX-08 | P1 | Analytics | Server-computed: time spent (excluding pauses), per-question time, topic and difficulty breakdown, answered/unanswered counts, stored on the session (`max_score`, `correct_count`, `answered_count`, `time_spent_seconds`) |
| EX-09 | P1 | History | New "Natijalarim" view for all users: completed attempts with score, accuracy, time, reason, link to review. Progress/Dashboard queries filtered to `status = 'completed'` |
| EX-10 | P1 | Flag for review | Per-session flag saved through autosave; shown in grid, legend and submit dialog |
| EX-11 | P1 | Save state + leave guard | Header indicator; `beforeunload` while unsaved; exit calls `/api/exam/abandon` so "answers are deleted" is true on the server |
| EX-12 | P2 | Question types | `true_false`, `numeric` (+ `answer_tolerance`), `multi_select`; renderer registry in `src/components/exam/questionTypes/`; server answer normalisation per type; practice checking extended in SQL |
| EX-13 | P2 | Configurable scoring | `mock_tests.scoring_config jsonb`: `multiSelect: 'partial' | 'strict'`, `negativeMarking: 0…1` (fraction of a choice question's points deducted for a wrong answer; total floored at 0) |
| EX-14 | P2 | Admin | Question editor supports the new types and tolerance; test editor has scoring options; per-test results list |
| EX-15 | P3 | Essay inline error highlights, photo essays, video explanations, formula sheet | Not implemented: needs AI-cost, storage and content decisions by the owner |

## Security requirements carried into the work

- New write paths are service-role functions with `EXECUTE` revoked from `anon` and
  `authenticated`; the new table has RLS with read-own only and no client write policy.
- Answer keys (`correct_*`, `answer_tolerance`, explanations) never appear in exam
  responses before submission.
- Request bodies validated (UUIDs, batch ≤ 200 items, answer size per type).
- Autosave has its own rate limit (120 requests/minute per user).
