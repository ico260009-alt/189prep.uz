# Scoring and results

Confidence labels: [evidence-and-limitations.md](evidence-and-limitations.md).

## MilliyMock

| Feature | Finding | Confidence |
| --- | --- | --- |
| Results fetched from the server per attempt | `user-test-attempt/get-results?testAttemptId=` | Inferred (bundle) |
| Persistent review page per attempt | `/explanation?testId=&attemptId=`; reachable from history (`/natijalarim`) | Inferred (bundle) |
| Totals | Total score, "{correct} of {total}", % correct, % incorrect | Inferred (`explanation.totalScore`, `explanationPage.stats.*`) |
| Omitted answers | Separate state, not counted as incorrect | Inferred (`explanation.feedback.omitted`) |
| Per-question review | Your answer, correct answer, explanation, complexity, optional video; previous/next navigation; report a problem | Inferred |
| Certificate | Download from the review when the result qualifies; "certificate preparing" state | Inferred + Stated (≥ 46 %) |
| Essay result | Score /24, 75-point scale value, word count, error count, error categories (sentence structure, spelling, punctuation, suffixes, word use), inline highlights with comments, on-topic and plagiarism checks | Observed (mockup on `/essay-tekshirish`) |
| Dashboard | Tests solved, average %, best %, line chart of the last 5 or 10 tests, calendar with the next exam date | Observed (mockup on `/platforma`) |
| Statistics page | `/statistika`; bank statistics by difficulty and domain, weak topics, streak, activity | Inferred |
| Scoring formula | **Unknown.** The essay mockup shows 17/24 alongside 53.1/75 | — |

## 189Prep before this work (from code)

| Feature | Finding |
| --- | --- |
| Grading | Server-side, against stored keys (`lib/scoring.js`), atomic finalize (migration 004). Good |
| Results page | Rendered from `sessionStorage`. After leaving it, **a past exam cannot be reviewed again** |
| Unanswered questions | Counted and shown as wrong ("Xato") |
| Breakdown | DTM blocks only; no topic breakdown for other systems |
| Time spent | Computed on the client from a timer that resets on refresh, so it can be wrong |
| History | `/progress` lists sessions (premium only). It does not filter by status, so in-progress and abandoned sessions appear with a score of 0 and lower the averages |
| Dashboard averages | Same unfiltered query: abandoned sessions count as 0 |
| Duplicate submit | Second submit rejected by the database. Good, but if the first response was lost on the network the student sees an error although the exam was graded |
| Explanations | Shown on the one-time results page when the question has one |

## Required improvements

- **P0** Persistent, server-built review for any completed session owned by the user
  (`/api/exam/review`), including explanations, with answer keys released only
  after submission.
- **P1** "Unanswered" category in totals and review.
- **P1** Topic and subtopic breakdown for every exam system.
- **P1** Server-measured time spent (excluding pauses) and per-question time.
- **P1** History and charts count only completed sessions.
- **P1** Idempotent submit: re-submitting a session that is already graded returns
  the stored result.
