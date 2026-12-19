# Feature matrix: MilliyMock vs 189Prep

"MilliyMock" column confidence: O = observed, S = stated, B = inferred from the public
bundle, ? = unknown. "189Prep" describes the code **before** this work. Roadmap IDs
refer to [technical-recommendations.md](technical-recommendations.md).

| # | Feature | MilliyMock | 189Prep (before) | Required improvement | Priority | ID |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Server-side attempt created at start | Yes (B) | Yes | — | — | — |
| 2 | Remaining time from the server | Likely (B: resume + focus re-sync) | **No**: client restarts at full duration on refresh | Server deadline + server clock offset | P0 | EX-01 |
| 3 | Pause | Server-side, 7-day hard cap (B) | Client-only; server deadline keeps running, so later submits fail | Server pause/resume that moves the deadline, server-enforced limits | P0 | EX-02 |
| 4 | Answer autosave to server | Yes (S) | **No**, device `localStorage` only | Debounced batch autosave with sequence numbers | P0 | EX-03 |
| 5 | Resume on another device / after clearing storage | Yes (S) | No | Restore answers from server | P0 | EX-03 |
| 6 | Change answers until expiry | Yes (S) | Yes (locally) | Server rejects saves after the deadline | P0 | EX-03 |
| 7 | Expiry with page closed | ? | Answers lost, session stays `in_progress` | Grade expired sessions from saved answers | P0 | EX-04 |
| 8 | Lifecycle enforcement | ? | Not enforced | DB trigger: valid transitions only; reason recorded (manual / timeout) | P1 | EX-05 |
| 9 | Duplicate submit | ? (bank has 409 for concurrent saves) | Rejected, but client shows an error if the first response was lost | Idempotent submit returns the stored result | P1 | EX-06 |
| 10 | Persistent per-attempt review | Yes (B `/explanation?attemptId`) | **No**, one-time page from `sessionStorage` | `/api/exam/review` built from stored attempts | P0 | EX-07 |
| 11 | Unanswered as a category | Yes (B "omitted") | Counted as wrong | Separate category in totals and review | P1 | EX-07 |
| 12 | Explanations per question | Yes (S) | Yes, one-time page | Included in persistent review | P0 | EX-07 |
| 13 | Topic breakdown | Bank: by domain/difficulty (B) | DTM blocks only | Topic + difficulty breakdown, all systems | P1 | EX-08 |
| 14 | Time statistics | Bank: per question (B) | Client estimate | Server-measured duration (minus pauses), per-question time | P1 | EX-08 |
| 15 | Exam history | `/natijalarim` (B) | `/progress`, premium, includes abandoned sessions as 0 | Free history of completed attempts with review links; filter by status | P1 | EX-09 |
| 16 | Progress graph | Last 5/10 tests chart (O mockup) | Yes (premium), polluted by abandoned sessions | Count completed sessions only | P1 | EX-09 |
| 17 | Flag for review | ? (bank has save/bookmark) | Permanent bookmarks only | Per-exam flag, saved with the answer, shown in grid and review dialog | P1 | EX-10 |
| 18 | Submit confirmation with unanswered list | Confirm dialog (B); bank lists unanswered | Yes, with grid | Add flagged count, unsaved-changes guard | P2 | EX-10 |
| 19 | Leave guard | Yes (B) | Exit dialog only | `beforeunload` warning while unsaved | P1 | EX-11 |
| 20 | Save/connection indicator | Offline messages (B) | None | "Saved / Saving / Offline" indicator, retry with back-off | P1 | EX-11 |
| 21 | Single-choice | Yes | Yes | — | — | — |
| 22 | Free / short answer | Yes | Yes (`written`) | — | — | — |
| 23 | Numeric with tolerance | ? | No | `numeric` type, `answer_tolerance` | P2 | EX-12 |
| 24 | Multi-select with partial credit | Not found | No | `multi_select` type, configurable scoring | P2 | EX-12 |
| 25 | True/false | Not found | No | `true_false` type | P2 | EX-12 |
| 26 | Extensible renderer | ? | Inline `if/else` in one 1,166-line component | Renderer registry | P1 | EX-12 |
| 27 | Configurable scoring | ? | Fixed (DTM weights, else `points`) | Per-test `scoring_config`: multi-select mode, negative marking | P2 | EX-13 |
| 28 | Admin: question types and scoring | ? | mcq/written/multipart/essay/matching | New types + tolerance + scoring config in admin | P2 | EX-14 |
| 29 | Admin: results per test | ? | Reports/analytics only | Attempts list with scores per test | P2 | EX-14 |
| 30 | Essay: AI score, inline error highlights by category | Yes (O mockup) | AI score + feedback text (`/api/grade-essay`) | Inline highlights by category | P3 | EX-15 |
| 31 | Essay by photo (OCR) | Yes (B) | No | — | P3 | EX-15 |
| 32 | Formula reference sheet | Yes (B) | Calculator (DTM) | — | P3 | — |
| 33 | Certificate | ≥ 46 % (S) | Milliy result sheet (`CertificateModal`) | — | — | — |
| 34 | Video explanations | Yes (B) | No | — | P3 | — |
| 35 | Highlighting text in question | ? | Yes (`HighlightableText`) | — | — | — |
| 36 | Calculator | ? | Yes (`DraggableCalculator`) | — | — | — |
| 37 | Report a question error | Yes (B) | Yes (`error_reports`) | — | — | — |
| 38 | Exam systems | Milliy only | DTM, Milliy, A-Level, SAT, IELTS, AP | — | — | — |
