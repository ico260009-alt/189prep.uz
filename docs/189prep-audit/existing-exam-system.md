# Existing exam system (before this work)

| Area | Implementation | Assessment |
| --- | --- | --- |
| Catalogue | `MocksView` reads `mock_tests` (RLS: published only), premium tag, availability window, attempt counts via `mock_tests_with_unique_users` | Works |
| Start | `/api/start-exam`: test visible, premium entitlement, then `create_exam_session` (resumes an unexpired in-progress session for the same test; otherwise abandons other in-progress exams and creates one with `expires_at`) | Works; abandoning silently discards another exam |
| Questions | `/api/get-exam-questions`: owner, `in_progress`, not expired; selects non-answer columns only | Secure |
| Question types | `mcq`, `matching` (graded like mcq), `written` (comma-separated accepted answers, A-Level AI equivalence), `multipart_ab` (half credit per part), `essay` (AI, separate scale) | No true/false, numeric or multi-select |
| Rendering | Inline in `ExamLayout`, duplicated for the PDF answer sheet | Hard to extend |
| Navigation | Previous/next, question grid with answered/bookmarked states, mobile drawer, review dialog listing empty questions | Good |
| Flags | Bookmark toggles the permanent `bookmarks` table | Not a per-exam review flag |
| Timer | Client `setInterval` from `duration_minutes`, reset on every load | **Defect**: ignores the server deadline |
| Pause | Client-only, 2 pauses / 5 minutes | **Defect**: server deadline keeps running |
| Persistence | `localStorage` (6 h) keyed by exam; restored only if the session id matches | Device-only |
| Expiry | Client auto-submits at 00:00 if the page is open; server accepts 60 s grace | Closed page = answers lost, session never graded |
| Submission | Server grading + `finalize_exam_submission` (one transaction) | Good; error shown if the first response is lost |
| Results | `ScoreReportModal` from sessionStorage: score, accuracy, Milliy band estimate, DTM block table, per-question review with explanation, certificate (Milliy) | One-time; unanswered shown as wrong |
| History | `ProgressView` (premium): chart + table; `DashboardView`/`WorkspaceLayout` stats | Queries do not filter `status`, so in-progress/abandoned sessions count as 0 |
| Essay | `/api/grade-essay` once per session; score shown separately | Works |
| A-Level | Papers submitted one by one with a break screen | Works |
| Admin | `AdminTests` (create/edit/publish, schedule, premium), `AdminQuestionsManager` (manual entry, AI PDF import, review status, bulk topic) | No scoring options, no per-test results |
| Legacy | `App.processPendingExamSubmit` tries to insert a `test_sessions` row with a client-supplied score from `localStorage` | Blocked by RLS (no insert policy); dead code that should go |

## Reusable pieces kept

`lib/scoring.js` (extended), `create_exam_session`, `finalize_exam_submission` pattern,
`get-exam-questions` column allow-list, `ScoreReportModal` and `Results.css`, the
question grid and drawer CSS in `Exam.css`, `MathText`, `HighlightableText`,
`Modal`, `withholdSealedKeys`.
