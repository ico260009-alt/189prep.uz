# 08 — Business logic security: subscriptions, exam lifecycle, data protection

## 1. Subscriptions and entitlements

**Model**
- `profiles.subscription_tier` takes the values `free`, `pro` or `plus`; `profiles.subscription_until` holds the expiry.
- Entitlement is computed in two places with the same rule:
  - SQL: `has_active_subscription()` (003);
  - JS: `shared/entitlements.js` and `lib/entitlements.js`.
- There is no payment gateway. Payment is manual (Telegram), and an admin then extends the subscription.

**Can premium be obtained without entitlement?**

| Path | Result | Evidence |
|---|---|---|
| Set own `subscription_*` through PostgREST | No | There is no user UPDATE policy on `profiles`. `update_my_profile` whitelists fields. The 003 insert policy allows only a plain free profile (`security.test.js:203-220`). |
| Start a premium mock through the RPC | No | `create_exam_session` checks `has_active_subscription` (`security.test.js:73-90`). |
| Read premium questions through practice, random practice, bookmarks or metadata | No | 003 gates, re-verified by reproduction. |
| Insert a "paid" transaction | No effect | Users can insert only `pending` rows, and nothing automated reads `transactions` to grant access. |
| Paid AI tutor and progress analysis | No | `requirePaidSubscription` (`lib/entitlements.js:18-30`), which also rejects suspended users. |
| **AI essay grading** | **Yes, effectively unlimited** | SEC-03 |
| Admin AI import | Available to every user (not a premium feature, but paid infrastructure) | SEC-02 |
| Expiry | Correct | Both SQL and JS compare `subscription_until > now()`. Renewal follows Tashkent calendar months (`shared/subscriptionRenewal.js`, unit-tested). |

**Atomicity**
- `admin_renew_subscription` (006) is safe against double submission and concurrent renewals:
  - it locks the profile row (`FOR UPDATE`);
  - it computes the start from the current expiry;
  - it writes the ledger row and the profile in one transaction;
  - it deduplicates on `request_id`;
  - it refuses a second renewal within 10 minutes.
- The tests in `tests/db/renewal.test.js` cover this.
- **Gap:** the older admin path in `ProfileView.jsx:109-124` (toggle Pro for a year) and `AdminUsers.jsx` write `profiles` directly. They bypass the ledger and the audit log (SEC-20).

**Score: subscription 6/10.** The core entitlement checks are sound and tested, the renewal design is good and there is no payment-callback surface. Points are lost on the free-grading bypass, admin AI exposure and the unaudited admin toggles.

## 2. Exam lifecycle

| Step | Control | Weakness |
|---|---|---|
| List | RLS hides hidden tests; schedule shown client-side | — |
| Start | `create_exam_session`: suspension, hidden, schedule window, premium. One in-progress exam per user. Resumes an existing session and abandons other in-progress ones. Sets `expires_at`. | Allows retakes of completed tests (no attempt limit) |
| Load questions | Ownership check; key columns not selected | Returns ids of draft/pending questions too (no status filter, `server.js:908-912`) |
| During the exam | `exam_integrity_events` (client-reported) | **Practice oracle reveals keys (SEC-01).** Integrity events are client-side signals and can be suppressed. |
| Timer | Server `expires_at` + `SUBMIT_GRACE_SECONDS` enforced in `finalize_exam_submission` | — |
| Submit | Server grading (`lib/scoring.js`); atomic finalize; one submission only; attempts written by the service role | Sequential-write fallback if 004 is missing (now applied on the observed project) |
| Review | Response contains full question rows (keys and explanations) | Combined with retakes, later attempts are not independent |
| Essay | Groq grading; one free claim per session; claim released on error | SEC-03 |
| Results | Own results via RLS; admin sees all | No public leaderboard found, so a cheater's gain is limited to their own record and the statistics |

**Scoring logic** (`lib/scoring.js`, unit-tested in `tests/unit/scoring.test.js`)
- MCQ answers match by index or by option text.
- Written answers match any of the comma-separated accepted forms.
- Multipart answers get half credit.
- Gemini equivalence (`server.js:928-970`) is used only on request, on completed exams.
- No manipulation path was found: the client cannot send points.

**Score: exam integrity 3/10.**
- The submission pipeline is well engineered: server grading, an atomic and expiry-checked finalize, and no client-writable results.
- However, the answer key of an open exam is one RPC away for any participant (SEC-01), and retakes after a full key review are unlimited.
- For a mock-exam platform this is the most important weakness.

## 3. Data protection

**Personal data held**
- `profiles`: e-mail, full name, phone, Telegram id and username, avatar URL, target university and score.
- `login_logs`: IP address and user agent.
- `ip_blacklist`.
- `test_sessions` and `attempts`: results.
- `user_presence`.
- Essays and tutor prompts are sent to Groq and Gemini.

| Control | Status |
|---|---|
| Isolation between users | RLS select-own on profiles, sessions and attempts (tested) |
| Presence privacy | Fixed (005; no user ids on the public channel) |
| Input hygiene for display names | 007 `clean_display_text` (not applied, SEC-22); the pre-007 trigger stores raw metadata names |
| Admin CSV export | Exports e-mail and phone of all users (`AdminReports.jsx:67-71`). Formula injection is neutralised (`src/pages/Admin/csv.js`). Admin-only; downloads are not logged. |
| Logs | Raw AI output logged on parse failure (`server.js:597,697,808`); may contain question content but not user PII. `login_logs` retention: none defined. |
| Third-party processing | Essays and prompts go to Groq and Gemini. Check that the legal pages (`src/pages/LegalPage/LegalPage.jsx`) name these processors. Wording not assessed. |
| Secrets in repository | None found (Gitleaks history and working tree, Trivy). The only JWT is the public anon key. |
| Transport | HSTS with preload (`vercel.json`); Supabase over HTTPS |
| Retention / deletion | User deletion cascades from `auth.users` (tested for presence). There is no documented retention period for logs or results. |

**Score: data protection 6/10.** Isolation is good and no secret was found in the repository. Points are lost on: no retention policy, unlogged bulk PII export, raw-text logging, and unsanitised display names in the live trigger.
