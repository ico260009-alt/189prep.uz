# Technical debt (exam system)

| # | Debt | Cost | Action in this work |
| --- | --- | --- | --- |
| T1 | `ExamLayout.jsx` mixes three flows and all renderers (1,166 lines) | Every change risks the other flows | Question rendering moved to a registry (`src/components/exam/questionTypes/`); sync logic moved to `src/pages/ExamArena/examSync.js`. Full split of the three flows left for later |
| T2 | Client fallback scoring in `handleSubmit` duplicates and diverges from `lib/scoring.js` | Wrong scores if the server call is skipped | Removed: results always come from the server |
| T3 | Results kept only in `sessionStorage` | No history review | Server review endpoint + `/exam/review/:sessionId` |
| T4 | History queries without a status filter (3 places) | Averages include abandoned attempts as 0 | Fixed |
| T5 | Dead legacy code `processPendingExamSubmit` | Confusing, client-authored score path | Removed |
| T6 | Uzbek-only exam UI strings inline | Russian users see Uzbek in the exam | Not changed (consistent with the current exam screen); recorded |
| T7 | No automated browser test of the exam flow | Regressions found by hand | Added `tests/e2e/exam_engine.py` |
| T8 | `/api/grade-answer` kept though unused | Extra attack surface (already server-key-only) | Not changed |
| T9 | `xlsx` pinned to a CDN tarball | Install depends on `cdn.sheetjs.com` | Not changed |
