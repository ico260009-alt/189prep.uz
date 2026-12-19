# 10 · Free-tier and paid-tier entitlement tests

Date: 2026-12-18. Scope: tests only. No application, migration or production change.
All tests use synthetic users on a throwaway local PostgreSQL and the in-memory Supabase fake.

## Which sources can be trusted

| Source | Who can write it | Trusted for entitlement? |
|---|---|---|
| `profiles.subscription_tier`, `subscription_until`, `is_suspended`, `role` | admins (RLS), `admin_renew_subscription` (admin-only), service role | **Yes, the only source** |
| `transactions` rows | student: own rows, `pending` only; admins | No. A payment request is not a subscription until an admin renews the profile |
| Auth `user_metadata` | the user (`supabase.auth.updateUser`) | No |
| Auth `app_metadata` | service role only | Not used for tiers (only `telegram_id`) |
| Request body, headers, client UI state (`isSubscriptionActive` in React) | the client | No. The UI gate is UX only |

The rule itself exists twice and must agree:
- `shared/entitlements.js` `isSubscriptionActive` (server and client);
- SQL `public.has_active_subscription()` (migration 003), used by `can_access_test`, `create_exam_session` and the practice RPCs.

Plus and Pro unlock the same features.

## New tests

### `tests/db/tiers.test.js` (38 tests, real migrations)

- **JS↔SQL parity.** A 14-case matrix evaluated in one transaction, so the JS rule gets the same row and the same `now()` as the SQL rule:
  - free, free with a future date;
  - active Plus and Pro, expired Plus and Pro;
  - the exact `until = now()` boundary, ±1 second;
  - NULL expiry; suspended Plus and Pro;
  - the admin role alone.
  - Also: `can_access_test` follows the subscription for premium tests and is always true for free tests.
- **Payments.** A student can:
  - file only their own `pending` transaction;
  - not insert `paid` or `rejected`;
  - not insert for another user;
  - not update their own row to `paid`;
  - not delete their payment history;
  - not read another user's transactions.

  A `paid` transaction alone grants no tier.
- **Trusted fields.**
  - A direct UPDATE of the user's own `subscription_until`, `subscription_tier`, `is_suspended` or `role` changes nothing.
  - `update_my_profile` has no tier parameter and leaves the tier fields untouched.
  - A student cannot call `admin_renew_subscription` on themselves.
- **Immediate effect.** Each of these takes effect on the very next RPC call:
  - expiry, downgrade, suspension, admin upgrade;
  - across `get_question_metadata`, `generate_random_practice_session`, `create_practice_session` and `create_exam_session`.
  - Anon cannot call any of the tier-checking RPCs.

### `tests/api/tiers.test.js` (22 tests, `server.js`)

- **Forged claims.** A free user, and separately an expired Pro user, sends forged claims in:
  - auth `user_metadata` and `app_metadata`;
  - the request body (`subscription_tier`, `isPremium`, `role`, another user's id);
  - custom headers.

  The result: 403 on `/api/ai-tutor`, `/api/analyze-progress`, premium `/api/start-exam` and admin `/api/detect-boxes`. No AI call is made and no session is created.
- **No cached entitlement.** Each change is honoured on the next request:
  - Pro → free → Pro;
  - Plus expiring between two requests;
  - suspension (which also blocks free features);
  - free → Plus.
- **Malformed data counts as free:**
  - unknown, wrong-case, padded or NULL tier;
  - NULL, empty or unparseable expiry;
  - a missing profile row (403, never 500).
- **The free tier still works:** free mock start; anonymous callers get 401.

## Do the tests catch real bugs? (mutation check)

I broke the code on purpose, one change at a time, ran the tests, then restored the file. The working tree was clean afterwards.

| # | Deliberate bug | New tests | Existing suite |
|---|---|---|---|
| M1 | JS expiry boundary `>` → `>=` | **fail** (1) | pass, missed |
| M2 | JS rule ignores suspension | **fail** (2) | not run |
| M3 | Server trusts `user_metadata.subscription_tier` | **fail** (3) | pass, missed |
| M4 | Server trusts `body.isPremium` | **fail** (3) | pass, missed |
| M5 | Entitlement cached per user | **fail** (4) | pass, missed |
| M6 | Tier parsed case- and space-insensitively | **fail** (2) | pass, missed |
| M7 | RLS lets students insert `paid` transactions | **fail** (3) | pass, missed |
| M8 | A trigger grants Pro when a transaction becomes `paid` | **fail** (3) | pass, missed |
| M9 | SQL rule ignores suspension | **fail** (3) | pass, missed |
| M10 | Students may UPDATE their own profile | **fail** (7) | not run |

"Existing suite" means `tests/api/{server,remediation,auth}.test.js` for the server bugs, and `tests/db/{security,renewal}.test.js` plus `tests/unit/entitlements.test.js` for the rule and database bugs.

Full suite: `TMPDIR=/tmp npm test` → **468 pass, 0 fail** (408 before this change).

## Observation (not changed)

- An admin **without** a subscription is handled differently by the two layers:
  - the database lets them start a premium mock (`create_exam_session` skips the premium check for `is_admin()`);
  - `server.js` `/api/start-exam` refuses with 403, because it checks only `ent.active`.
- The server is the stricter of the two, so this is not a security issue. It may matter if admins preview premium mocks through the app.
- It is left as is: the tests do not lock in either behaviour.
