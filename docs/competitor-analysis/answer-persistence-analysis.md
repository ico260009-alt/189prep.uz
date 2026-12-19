# Answer persistence

Confidence labels: [evidence-and-limitations.md](evidence-and-limitations.md).

## MilliyMock

| Behaviour | Finding | Confidence |
| --- | --- | --- |
| Answers saved during the exam | "Your answers are saved" | Stated (`/platforma`) |
| Answers survive a disconnect | Testimonial about losing internet and finding answers in place | Stated (testimonial) |
| Answers can be changed until time is up | "Until time runs out you can go back and correct them" | Stated |
| Client-side progress cache | A `test_progress_map` object in `localStorage`; essay text and uploads cached per question (`essay-mode-v1`, `essay-uploads-v1`) | Inferred (bundle) |
| Per-answer server call | Not determinable from endpoint names: there is a templated `user-test-attempt/{action}?testAttemptId=` call whose action is a variable | Unknown |
| Save confirmation in the UI | Bank mode: "Answer accepted. The result appears at the end." Exam mode: unknown | Inferred (bundle) |
| Concurrent save protection | Bank error "Save was pressed twice at the same time" (HTTP 409) | Inferred (bundle) |

## 189Prep before this work (from code)

| Behaviour | Finding |
| --- | --- |
| Where answers live during an exam | Browser `localStorage` only (`exam_progress:<exam>`), 6-hour TTL |
| Server copy | **None until submit.** The whole answer map is sent once, in `/api/submit-exam` |
| Other device / cleared storage / private window | Answers lost |
| Page closed until the deadline | Answers lost, session never graded |
| Save indicator | None (the sidebar says "answers are kept on this device for 6 hours") |
| Change answers before expiry | Yes, locally |
| Flag for review | Uses the permanent cross-exam bookmarks table, not a per-exam flag |

## Required improvements

- **P0** Server autosave: debounced batches of changed answers to a per-session answer
  table; each entry carries a client sequence number so a late, out-of-order request
  never overwrites a newer answer.
- **P0** Restore from the server on load (any device), merged with any unsent local
  changes.
- **P1** Visible save state ("Saved", "Saving…", "Offline, will retry") and a
  `beforeunload` warning while unsaved changes exist.
- **P1** Per-exam "flag for review" stored with the answer, separate from bookmarks.
- **P2** Per-question time spent, recorded with the answer.
