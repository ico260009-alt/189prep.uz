# Timer and session

Confidence labels: [evidence-and-limitations.md](evidence-and-limitations.md).

## MilliyMock

| Behaviour | Finding | Confidence |
| --- | --- | --- |
| Attempt is created on the server when a test starts | `user-test-attempt/start-test`; the exam URL carries `attemptId` | Inferred (bundle) |
| Resume after closing the page | `user-test-attempt/resume?testAttemptId=` | Inferred (bundle) |
| Time keeps running while away | Testimonial: "the internet went off; when I came back my answers were there and the time had not stopped, just like in the real exam" | Stated (testimonial, not verified) |
| Server-side pause | Pause and resume can fail with a network error message, so they are server calls; questions are hidden while paused | Inferred (bundle) |
| Hard attempt lifetime | "The attempt ends 7 days after the test started, even when paused" | Inferred (bundle UI text) |
| Re-sync on return to the tab | `focus` and `visibilitychange` listeners in the exam page | Inferred (bundle) |
| Expiry | "Vaqt tugadi" message; the bank's timed mode marks the current question unanswered when time runs out | Inferred (bundle) |
| Auto-submit when time is up, with the page closed | **Unknown** | — |
| Timer accuracy | **Unknown** (not measured) | — |

## 189Prep before this work (from code)

| Behaviour | Finding | Location |
| --- | --- | --- |
| Session created on the server with `expires_at = now() + duration` | Yes | `create_exam_session`, migration 003 |
| Resume on refresh | Yes, same session id is returned | `create_exam_session` |
| **Countdown source** | **Client only.** On every load the countdown restarts from `duration_minutes`, ignoring the server's `expires_at`. After a refresh the student sees more time than they have, and a submit after the real deadline (+60 s grace) is rejected | `ExamLayout.jsx` (`setTimeLeft(testData.duration_minutes * 60)`) |
| **Pause** | **Client only.** The countdown stops but the server deadline does not move. Pausing for 5 minutes near the end makes the final submit fail as "expired" | `ExamLayout.jsx` pause effect |
| Expiry with the page closed | The session stays `in_progress` forever and is only marked `abandoned` when the next exam starts. The student's answers are lost and no result exists | `create_exam_session` |
| Lifecycle states | `in_progress`, `completed`, `abandoned`; transitions not enforced by the database | `001_full_schema.sql` |

## Required improvements (feed the roadmap)

- **P0** Server-authoritative remaining time: the server returns `expires_at` and its
  own clock; the client derives the countdown from them and corrects drift on focus.
- **P0** Server-side pause that moves the deadline, with server-enforced limits
  (count and total pause time) and a hard lifetime cap.
- **P0** Expired sessions are graded from their saved answers instead of being lost.
- **P1** Explicit lifecycle with database-enforced transitions; no way back from a
  terminal state.
