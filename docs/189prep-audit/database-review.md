# Database review (exam tables)

Source of truth: `supabase/migrations/001…008`. The production database was **not**
queried for this review (rules of engagement: read-only production inspection needs
per-session approval, and it was not needed: the migrations are what production runs
according to `docs/security-remediation/09-PRODUCTION-MIGRATION-RECORD.md`).

## Tables

| Table | Key columns | Constraints / indexes | RLS |
| --- | --- | --- | --- |
| `mock_tests` | `exam_system` (6 values), `duration_minutes`, `is_premium`, `is_hidden`, `available_from/until` | `idx_mock_tests_subject` | Public read of published; admin all |
| `questions` | `question_type` CHECK (5 values), `options jsonb`, `correct_option_index`, `correct_answer_text`, `explanation_uz/ru`, `points`, `topic`, `difficulty` | `idx_questions_test_id_status`, topic/difficulty partial index | Admin all; users only bookmarked + served |
| `test_sessions` | `status` CHECK (`in_progress`, `completed`, `abandoned`), `session_type` (`exam`, `practice`), `score`, `started_at`, `completed_at`, `expires_at` | **`idx_one_active_exam`**: one in-progress exam per user; `(user_id, status)`; `(test_id)` | Read own; admin all; no user writes |
| `session_questions` | practice tracking | unique `(session_id, question_id)` | Read own |
| `attempts` | per-question outcome: `user_answer`, `is_correct`, `points_earned` | `(user_id, test_id)` | Read own; admin all |
| `bookmarks` | `(user_id, question_id)` unique | | Own, served questions only |

## Findings

| # | Finding | Impact | Addressed by |
| --- | --- | --- | --- |
| D1 | `attempts` has no `session_id`; a review of one attempt must guess rows by user, test and time | Past attempts cannot be reconstructed reliably | 009: `attempts.session_id` + index |
| D2 | No table for in-progress answers | Autosave impossible | 009: `exam_session_answers` |
| D3 | No pause or timing columns on `test_sessions` | Pause and time spent cannot be server-side | 009: `paused_at`, `pause_count`, `paused_seconds`, `time_spent_seconds` |
| D4 | Status transitions unconstrained | A buggy or privileged writer could reopen a completed session | 009: lifecycle trigger |
| D5 | Score summary not stored (`max_score`, correct/answered counts) | History and charts recompute or show raw scores only | 009: summary columns written at finalize |
| D6 | `question_type` CHECK lacks numeric, true/false, multi-select | | 009 |
| D7 | No per-test scoring configuration | | 009: `mock_tests.scoring_config` |
| D8 | `finalize_exam_submission` requires the deadline not to have passed | Timed-out sessions can never be graded | 009: `finalize_exam_session` with `p_reason = 'timeout'` |

All additions are columns with defaults, a new table, new functions and a trigger:
no existing row is rewritten, so applying 009 does not touch user data. The rollback
script drops only what 009 adds (`exam_session_answers` data is lost on rollback; it
only holds in-progress answers).
