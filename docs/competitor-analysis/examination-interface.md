# Examination interface

Confidence labels: [evidence-and-limitations.md](evidence-and-limitations.md). The exam
screen (`/test`) is behind registration and disallowed in `robots.txt`; nothing here
was observed in a live session.

| # | Feature | Observation | Evidence | Confidence | Technical interpretation | Limitation |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Pre-exam identity gate | Before the test: first name, last name, father's name, "printed on the certificate" | i18n `testPage.profileTitle`, `profileDescription`, `firstName…` | Inferred (bundle) | A profile-completeness check (`useProfileGate` chunk) runs before an attempt is created | Unknown whether it can be skipped |
| 2 | Timer | Countdown in the exam header; "Vaqt tugadi" (time is up) message | `testPage.timer`, `formatCountdown` chunk, `bank.session.timeUp` | Inferred | Countdown formatted on the client; see timer analysis for the source of truth | Accuracy not measured |
| 3 | Pause | Pause button; "Time stopped. Questions reopen when you resume"; questions are hidden while paused; "After 7 days from the start the attempt ends, even when paused" | `testPage.pause.*`, `pauseFailed`, `resumeFailed` | Inferred | Pause/resume are server calls (they can fail with a network error), and the attempt has a hard expiry 7 days after start | Number of pauses allowed unknown |
| 4 | Answered counter | "answered" count in the header | `answered-count`, `testPage.answered` | Inferred | Progress indicator | — |
| 5 | Question block | Question text with KaTeX, optional image, option list (`selectOption`), free-answer input with on-screen math keyboard (`openMathInput`, `closeMathInput`) | `TestQuestionBlock`, `TestInlineMathText` chunks | Inferred | Single-choice and free-answer formats | Multi-select not found |
| 6 | Option bank / matching | `testPage.optionBank`, "drag here" | i18n | Inferred | A shared bank of answer options (matching-style) for some questions | Layout unknown |
| 7 | Formula reference sheet | Floating "Formula" sheet; draggable, can grow/shrink/close | `testPage.reference*` | Inferred | Subject-specific reference image overlay | Which subjects have one unknown |
| 8 | Written answers with photo, AI-graded | Students may photograph handwritten work (up to N images); hints mention "exact match", "partial credit", "optional" | `testPage.aiReview.*` | Inferred | Written questions accept an image upload that an AI reviews for partial credit | Grading criteria unknown |
| 9 | Essay inside a test | Two modes: type or upload pages as photos; word and paragraph counters; AI transcribes photos | `testPage.essay.*`, `transcribeFailed` | Inferred | Essay is a question type inside the exam, with OCR transcription | — |
| 10 | Leave guard | "Navigating to other pages is blocked during the test. Use the button below to finish." Dialog: stay / leave | `testPage.leaveConfirm*`, `beforeunload` listener | Inferred | Router guard + `beforeunload` | — |
| 11 | Focus / visibility | Listeners for `focus` and `visibilitychange` in the exam page | TestPage chunk | Inferred | Likely re-syncs the timer and state when the tab becomes visible again | Purpose not confirmed |
| 12 | Fullscreen | `fullscreen` referenced in the progress component | `testProgress` chunk | Inferred | Optional fullscreen mode | — |
| 13 | Submit confirmation | "Finish the test and go to the results page?" Yes / No | `testPage.submitConfirm*` | Inferred | Single confirm dialog | Whether it lists unanswered questions unknown (the bank's does: "{n} will stay unanswered") |
| 14 | Submit failure | "Could not submit the test…" with retry | `testPage.submitFailed`, `retry` | Inferred | Client-side retry | — |

## Question bank (practice mode, separate from mock exams)

Inferred from `bank.*` strings: practice and **timed** modes, cross-out of options
("Chiqarib tashlash" / restore), save (bookmark) question, report a question with a
category (wrong key, unclear question, wrong explanation, formatting, other), finish
warning listing unanswered questions, "review all" and "review mistakes", average time
per question, streaks, activity heat map, weak topics, accuracy by difficulty and by
domain, first-try-correct rate, and a stats reset.

## Usability observations (public pages)

- No horizontal overflow at 390, 820 or 1440 px on any public page.
- On phones the product mockups on `/platforma` and `/essay-tekshirish` shrink to an
  unreadable size.
- Subject pages (`/math` etc.) show the registration form directly, with no preview of
  what a test looks like.
