# 189Prep architecture review (exam system focus)

Reviewed 2026-12-19 on branch `claude/charming-tesla-u7yv9a` (base `90d5dde`, after the
security remediation of PR #1).

## Stack

| Layer | Technology | Notes |
| --- | --- | --- |
| Frontend | React 19, React Router 7, Vite 8, plain CSS with design tokens (`src/styles/tokens.css`), lucide icons, recharts, KaTeX | No TypeScript; lint with oxlint |
| API | Express 5 in `server.js` (1,708 lines), deployed on Vercel through `api/index.js` | helmet, CORS allow-list, rate limits (Redis store when `REDIS_URL` is set), body size limits, IP blacklist |
| Database | Supabase PostgreSQL; migrations `supabase/migrations/001…008` | RLS on every table; writes to sessions/attempts only through SECURITY DEFINER functions or the service role |
| Auth | Supabase Auth (e-mail, Google, Telegram login via the API) | `authMiddleware` verifies the bearer token and requires a confirmed address |
| AI | Gemini/Groq for essay grading, PDF parsing, A-Level written equivalence, tutor | Server-side keys |
| Tests | `node --test`: unit (pure logic), API (Express against an in-memory Supabase fake), DB (real PostgreSQL 16 cluster with a Supabase stub); Python Playwright scripts with intercepted network | 408 passing at the start of this work |

## Exam request flow (before this work)

```
MocksView ──onStartExam(testId)──> App.handleStartExam ─> sessionStorage(examConfig) ─> /exam
ExamLayout
  ├─ POST /api/start-exam      → create_exam_session() (user JWT)  → session id
  ├─ POST /api/get-exam-questions (service role, no answer fields)
  ├─ answers kept in React state + localStorage (6 h)
  ├─ countdown: setInterval from duration_minutes
  └─ POST /api/submit-exam {answers} → lib/scoring.gradeSubmission → finalize_exam_submission()
App.handleExamComplete → sessionStorage(result) → /exam/results (ScoreReportModal)
```

## Strengths

- Answer keys never reach the browser before submission; grading is server-side and
  atomic (migration 004); suspended accounts are cut off in the database (008).
- Ownership checks on every session endpoint; UUID validation at the boundary.
- A real-PostgreSQL test harness makes database changes verifiable offline.

## Structural weaknesses relevant to the exam system

1. **State of an attempt lives in the browser.** Timer, pause and answers are
   client-only; the server only knows start and submit.
2. **`ExamLayout.jsx` is a 1,166-line component** combining three flows (mock, custom,
   A-Level), rendering of every question type, timers and submission.
3. **Results are ephemeral** (sessionStorage); no API returns a past attempt.
4. **Scoring duplicated in the client**: `ExamLayout.handleSubmit` still computes a
   score locally as a fallback, with rules that differ from `lib/scoring.js`.

See [existing-exam-system.md](existing-exam-system.md) for details and
[technical-debt.md](technical-debt.md) for the list of debts.
