# 15 — fp-check verification record

**Purpose:** this record documents the false-positive verification for every finding in [04-SECURITY-FINDINGS](04-SECURITY-FINDINGS.md). It follows the `fp-check` skill (Trail of Bits, plugin 1.0.5): Step 0, routing, Phases 1–5, the 13-item devil's-advocate checklist, the six gates, then a TRUE POSITIVE / FALSE POSITIVE verdict.

**Why this document exists:** the first version of the audit used the fp-check *method* only loosely and claimed "gates applied by hand" without recording them. This record replaces that claim. Where it changes an earlier conclusion, 01, 04, 12 and 14 have been updated to match.

## How it was run

| Finding | Route | Phase 1 (data flow) | Phase 2 (exploitability) | Phase 4 (PoC) |
|---|---|---|---|---|
| SEC-01 | **Deep**: cross-component (Express → PostgREST → SECURITY DEFINER → submit), logic bug | `fp-check:data-flow-analyzer` agent | `fp-check:exploitability-verifier` agent | Executable DB PoC + negatives (auditor) |
| SEC-02, 03, 04, 07 | Standard: single component, clear claim | Auditor | Auditor | Executable PoC + negatives |
| SEC-05 … SEC-12 | Standard | Auditor | Auditor | Executable where the impact is local; config evidence otherwise |
| SEC-13 … SEC-21 | Standard (hardening claims) | Auditor | Auditor | Pseudocode or code reference |

- **Phases 3 and 5 and the gate review** were done by the auditor. The skill reserves these for the orchestrator; they are not delegated.
- **The `fp-check:poc-builder` agent was not used.** The auditor wrote the PoCs directly on the project's own harnesses:
  - `tests/db/pg.js` (real Postgres plus every migration);
  - `tests/api/fakeSupabase.js` (offline Express routes, with AI providers stubbed so no external call is made).
- **PoC files** stay in the session scratchpad and are not committed (brief §15):
  - `audit-poc.test.mjs`: 13 tests, all pass;
  - `api-poc.test.mjs`: 9 tests, all pass.
  - Each exploit test has a matching **negative** test that shows the precondition and normal behaviour.

## Results

**TRUE POSITIVES: 5. FALSE POSITIVES (as vulnerabilities): 16.** One further item, SEC-22, is not a bug claim; it needs information.

| ID | Verdict | Severity | One-line reason |
|---|---|---|---|
| SEC-01 | **TRUE POSITIVE** | High | Answer keys of a live (and of a not-yet-open) exam are readable through practice RPCs |
| SEC-02 | **TRUE POSITIVE** | Medium | A non-admin can call the admin-only Gemini import endpoints |
| SEC-03 | **TRUE POSITIVE** | Medium | Unlimited AI essay grading (a paid feature) for free users |
| SEC-04 | **TRUE POSITIVE** | Medium | Permanent, targeted Telegram sign-in lock-out by identity squatting |
| SEC-07 | **TRUE POSITIVE** | Low | Suspended users keep exam and practice capabilities |
| SEC-05 | FALSE POSITIVE (hardening) | — | Gate 3: defense-in-depth against credential stuffing; primary controls intact |
| SEC-06 | FALSE POSITIVE (hardening) | — | Gate 3: every anon-callable function re-checks `auth.uid()` or fails; no impact shown |
| SEC-08 | FALSE POSITIVE (hardening) | — | Gate 3: a user can only alter text shown to themselves |
| SEC-09 | FALSE POSITIVE (hardening) | — | Gate 3: forged rows only for the caller's own account; flooding is operational |
| SEC-10 | FALSE POSITIVE (not demonstrable) | — | Gate 6: depends on `REDIS_URL` and the instance count, which were not observable; the IP blacklist is defense-in-depth |
| SEC-11 | FALSE POSITIVE (hardening) | — | Gate 2: no script-injection sink found; CSP is defense-in-depth |
| SEC-12 | FALSE POSITIVE (dependency hygiene) | — | Gate 2: needs an existing prototype-pollution primitive; none found |
| SEC-13 | FALSE POSITIVE (hardening) | — | Gate 3: the attempt-cap race gives nothing that SEC-01 does not already give |
| SEC-14 | FALSE POSITIVE (latent) | — | Gate 2: every current table has forced RLS |
| SEC-15 | FALSE POSITIVE (latent) | — | Gate 6: needs a missing production secret |
| SEC-16 | FALSE POSITIVE (hardening) | — | Gate 3: only a DB error string while unhealthy |
| SEC-17 | FALSE POSITIVE (hardening) | — | Gate 2: needs access to server or proxy logs |
| SEC-18 | FALSE POSITIVE (hardening) | — | Gate 3: operational robustness (500s, large practice sessions) |
| SEC-19 | FALSE POSITIVE (design) | — | Gate 2: needs the service key, which already grants full DB access; replay needs a captured payload |
| SEC-20 | FALSE POSITIVE (hardening) | — | Gate 3: a repudiation gap for trusted admins, not an exploit |
| SEC-21 | FALSE POSITIVE (latent) | — | Gate 2: bearer-token auth means a reflected origin has no credential to use |
| SEC-22 | Not a bug claim | — | Needs information (production project identity, migration state, CI) |

**Effect on the report:** the earlier "11 confirmed vulnerabilities" becomes **5 true positives**: 1 High, 3 Medium, 1 Low. The other items stay in the register as hardening recommendations, because their fixes are still worthwhile.

## Gate review (all findings)

P = pass, F = fail, N/A = not applicable (no arithmetic condition involved; recorded as pass, per the skill's "or marked N/A").

| Gate | 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 | 09 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 Process | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P |
| 2 Reachability | P | P | P | P | P | P | P | P | P | P | **F** | **F** | P | **F** | **F** | P | **F** | P | **F** | P | **F** |
| 3 Real impact | P | P | P | P | **F** | **F** | P | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** |
| 4 PoC validation | P | P | P | P | P | P | P | P | P | **F** | **F** | **F** | P | P | P | P | P | P | P | P | P |
| 5 Math bounds | P | N/A | P | P | N/A | N/A | N/A | N/A | P | N/A | N/A | N/A | P | N/A | N/A | N/A | N/A | P | N/A | N/A | N/A |
| 6 Environment | P | P | P | P | P | P | P | P | P | **F** | **F** | P | P | P | **F** | P | P | P | P | P | P |
| **Verdict** | **TP** | **TP** | **TP** | **TP** | FP | FP | **TP** | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP |

---

## SEC-01 — TRUE POSITIVE (deep verification)

### Step 0 — claim, restated

**Claim.** A student who may start mock test T can obtain T's answer keys and explanations during the exam window, then submit a full-score exam.
- **Variant SEC-01b:** a scheduled free test's keys can also be read *before* it opens, with no exam at all.

**Root cause.**
1. `check_practice_answer` returns the key on every call (`001:691-698`).
2. `create_practice_session` admits any approved/published question of a test the user can access (`003:225-226`). There is no exclusion for a test with a live exam, or for a test whose window has not opened.
   - `can_access_test` ignores `available_from`/`available_until` (`003:69-76`).
   - `was_served_question` has no status filter (`003:89`).

**Trigger, threat model and context.**
- **Trigger:** `start-exam` → `get-exam-questions` (ids) → `start-practice {questionIds}` → `check-answer` with one wrong answer per question → `submit-exam`.
- **Threat model:** an ordinary authenticated student (ADV-2/3). The code runs as SECURITY DEFINER (owner postgres), so it bypasses RLS on `questions`.
- **Bug class:** logic / access control (business-logic information disclosure).
- **Context:**
  - The callers are the practice UI (`PracticeLayout.jsx:32-52, 156-186`) and custom tests (`ExamLayout.jsx:171-182`).
  - The functions can also be called directly through PostgREST.
  - Pre-003 history: the rollback script shows production's earlier `create_practice_session` filtered only by status (`2026-12-18_rollback_003-006.sql:63-82`).
  - The legacy `temp_schema.sql:394-396` returned the key **only when correct**, so the 001 behaviour is a regression of a safer contract.

### Phase 1 — data flow (`fp-check:data-flow-analyzer`)

**1.1 Trust boundaries.**
- Browser → Express (`authMiddleware`; service-role reads plus user-JWT RPCs).
- Browser → PostgREST directly (publishable key plus JWT; every RPC in the chain is granted to `authenticated`).
- PostgREST → SECURITY DEFINER functions owned by postgres, which bypass the forced RLS on `questions`.

**Source to sink, complete:**
1. Question ids come from `server.js:908-918`, or from `get_question_metadata` with no exam (`003:241-247`).
2. Admission happens at `003:225-226`. `can_access_test(T)` alone admits every test the user could start; `was_served_question` (`003:89`, no status filter) is a second, independent branch.
3. Disclosure happens at `001:691-698` on the first attempt. Nothing between `001:647` and `001:680` checks exam state.
4. Grading and finalize (`server.js:985-1041`, `004:37-47`) never look at practice activity.

**1.2 API contracts.**
- `check_practice_answer` is defined only in 001 (not redefined in 002–007).
- EXECUTE is granted to `authenticated` only (`001:702-703`, `003:238-239`).
- The "seal during an exam" policy (`001:377-387`) applies to direct SELECTs on `questions` only, not inside definer functions.

**1.3 Environment protections.**
- Rate limiters slow but do not block the attack, and they do not apply on the direct PostgREST path.
- Vercel, CSP and forced RLS are not relevant to this path.
- No environmental control blocks it.

**1.4 Cross-references.**
- `create_practice_session` and `check_practice_answer` each have a single server caller (`server.js:1139`, `1164`).
- `generate_random_practice_session` is a variant.
- `submit-exam` returns the keys after submission, which feeds unlimited retakes.
- No existing test covers the in-progress or pre-opening states (`security.test.js:138-171` covers premium/hidden only).

### Phase 2 — exploitability (`fp-check:exploitability-verifier`)

**2.1 Attacker control.** The attacker fully controls `questionIds[]` (1–200 per request, unbounded in SQL) and `userAnswer`. All session ids belong to the attacker. No check rejects a question whose test has a live exam.

**2.2 Bounds proof.** For N = 90 questions and D = 180 min (defaults, `AdminTests.jsx:21`, `001:96`):
- **Attempt cap:** the key is returned on attempt 1, and 1 ≤ 3, so the cap never applies.
- **Requests under `apiLimiter`:** start-exam, get-exam-questions, start-practice (N ≤ 200) and submit-exam make 4 requests; 4 ≤ 60 per minute.
- **Requests under `strictLimiter`:** 90 `check-answer` calls at 20 per 10 s fit in 5 windows, about 50 s.
- **Total:** about 1 min, which is far less than 180 min + 60 s grace.
- **Conclusion:** no bound prevents full extraction. Over PostgREST, no Express limiter applies at all.

**2.3 Race.** N/A. The attack is purely sequential, with no concurrency.

**2.4 Adversarial.** Each defence argument was tested and fails:
- "RLS hides keys": the functions are SECURITY DEFINER, so RLS does not apply.
- "Bookmark seal": that policy is not on this path.
- "Premium/hidden gates": these limit which tests can be attacked, not whether the attack works.
- "UI never offers this": the attacker calls the API directly.
- "Rate limits": disproved in 2.2.
- "Submission checks": they grade only the submitted answers.

### Phase 3 — impact

- **Real security impact:** **information disclosure** of a protected asset (exam answer keys), giving a false score. This is not an operational robustness issue.
- **Primary control vs defense-in-depth:** the key-withholding in `check_practice_answer`, and the admission rule in `create_practice_session`, are the **primary** controls that keep keys sealed. No other control protects keys during an exam. RLS on `questions` covers only direct reads.

### Phase 4 — proof of concept

**4.1 Pseudocode.**
```
Data flow: user JWT → POST /api/start-exam(T) → session E (in_progress)
           → POST /api/get-exam-questions(E) → ids[]
           → POST /api/start-practice({questionIds: ids}) → create_practice_session → P
           → for q in ids: POST /api/check-answer(P, q, "-1") → {correctOptionIndex | correctAnswer, explanations}
           → POST /api/submit-exam(E, answers = keys) → full score
Attacker controls: ids[], userAnswer
```

**4.2/4.3 Executable unit tests** (`audit-poc.test.mjs`, real Postgres with all migrations):
- `F1: answer key of a LIVE exam`: the exam is `in_progress`. The first wrong check returns `correctOptionIndex: 2` / `correctAnswer: "42"`, and the second attempt with the leaked key is graded correct.
- `VARIANT SEC-01b`:
  - for a free test with `available_from = now() + 2 days`, `create_exam_session` is refused;
  - `get_question_metadata` returns its question id;
  - the practice check returns `correctOptionIndex: 2`.
- `F1 variant`: a free test leaks with no exam, and random practice draws the test's questions.

**4.4 Negative PoCs:**
- `NEGATIVE SEC-01: a free user with no exam on the premium test cannot add its questions to practice` fails with "No accessible questions".
- `NEGATIVE SEC-01: the questions table itself stays unreadable during the exam` returns 0 rows.
- These show the precondition: the attacker must be allowed to start, or otherwise access, the test.

**4.5 Verification:** 13/13 tests pass. The PoC shows attacker control, the trigger and the impact.

### Phase 5 — devil's advocate (13 items)

1. **Full validation chain traced?** Yes, from Express input through both RPCs to the return statement, including grants and RLS.
2. **Defensive patterns mistaken for gaps?** No. The checks that exist (owner, type, status, attempt cap) were verified and do not cover exam state.
3. **Exploitable path confirmed?** Yes, executed against the real migrations.
4. **Data source attacker-controlled?** Yes: request JSON or direct RPC arguments.
5. **Bounds logic?** Proven: the attempt cap, id cap and rate limits do not stop it (2.2).
6. **TOCTOU?** Not claimed; N/A.
7. **API contract?** SECURITY DEFINER bypassing RLS is the documented contract, which the normal practice feature itself relies on.
8. **Internal vs external input?** The ids are user-supplied; the keys come from internal storage and are disclosed to the user.
9. **Pattern recognition only?** No. It was reproduced on the real schema.
10. **Concurrency proven where claimed?** No concurrency is needed.
11. **Real vs theoretical impact?** Real: a sealed asset is disclosed and the score is falsified. Business weight is in 04.
12. **Primary vs defense-in-depth?** Primary control (Phase 3).
13. **Checklist applied rigorously?** Yes. Two independent agents plus local execution agree.

**Uncertainty that would escalate:** none, apart from production schema identity (SEC-22). That changes *where* the bug is live, not whether it is real.

### Gates and verdict

All six gates pass (see the matrix).

**BUG SEC-01 TRUE POSITIVE** — Answer keys of a live or unopened exam are disclosed by `check_practice_answer` through `create_practice_session` (`001:691-698`, `003:69-99, 225-226`).

**Corrections made to 04 as a result:**
1. The root cause predates migration 003; 003 added a second admitting branch.
2. Filtering `was_served_question` alone does **not** fix it. The fix must:
   - withhold keys until the question is finished, **and**
   - exclude tests with a live exam, or tests outside their window, from **both** admission branches and from random practice.

---

## SEC-02 — TRUE POSITIVE (standard)

**Step 0.**
- **Claim:** `/api/detect-boxes` (`server.js:609`) and `/api/parse-cropped` (`:708`) are admin tooling (their only caller is `AdminQuestionsManager.jsx:147,169`), but any confirmed user can invoke them and spend Gemini quota.
- **Class:** function-level authorization (logic).
- **Threat model:** authenticated student.

**1. Data flow.**
- Trust boundary: browser → Express → Gemini (`TB1→TB2→TB4`).
- Validation:
  - `authMiddleware` (authentication only);
  - `aiLimiter` (30 per 15 min per user, per instance);
  - a check that `pageBase64`/`imageBase64` is present.
- No role check exists in `server.js`. The undeployed edge-function twin does check admin, which documents the intent.
- Environment: Vercel's 4.5 MB body cap limits the image size but does not block the call.

**2. Exploitability.**
- The attacker controls the image body.
- Bounds: N/A. The rate limit caps volume per account, but accounts are free (Telegram accounts are pre-confirmed).
- Race: N/A.

**3. Impact.**
- This is a **privilege escalation** to an admin-only capability, with real cost: platform-paid Gemini calls and quota exhaustion that denies the admin import.
- The role check is the primary control and it is missing.

**4. PoC** (`api-poc.test.mjs`):
- **Pseudocode:** `POST /api/detect-boxes {pageBase64} as student` → Gemini call → 200.
- **Executable:** a non-admin gets **200 from both endpoints, with 2 Gemini calls** (stubbed provider).
- **Negative:** an anonymous caller gets 401 with 0 Gemini calls.

**5. Devil's advocate.**
1. Validation chain traced: only auth and the limiter.
2. No defensive check was mistaken for a gap.
3. Path confirmed by execution.
4. Body is attacker-controlled.
5. Rate limit bounds volume but does not block (no math claim).
6. TOCTOU: N/A.
7. The Express contract has no implicit role check.
8. External input.
9. Executed, not pattern-matched.
10. Concurrency: N/A.
11. Real impact: cost, and denial of the admin feature.
12. The role check is primary, not defense-in-depth.
13. Applied fully.

**Verdict:** all gates pass. **BUG SEC-02 TRUE POSITIVE** — no admin check on the Gemini import endpoints.

## SEC-03 — TRUE POSITIVE (standard)

**Step 0.**
- **Claim:** the paid "Essay Review" capability is refused to free users without a session (existing test `server.test.js:181`). But `authorizeEssayGrading` grants one free grading *per session*, and free users can create unlimited practice sessions that contain an essay question (`server.js:1259-1263, 1279-1291`; `003:206-236` has no cap).
- **Class:** logic / entitlement bypass.

**1. Data flow.**
- Browser → Express (service role) → Groq.
- Validation: session ownership; an essay question must be present; the `essay_graded_at` claim is atomic per session.
- No per-user quota exists in SQL or Express.

**2. Exploitability.**
- The attacker controls the essay text and session creation.
- Bounds: a free user gets 1 grading per session and S sessions are unbounded, so gradings = S (bounded only by the per-instance `aiLimiter`, 30 per 15 min).
- Race: N/A.

**3. Impact.**
- **Privilege escalation** to a paid feature, plus Groq cost.
- The per-user entitlement is the primary control; the per-session claim was designed for exams and is not a substitute.
- The existing test `server.test.js:225-230` deliberately allows one grading per practice session. The design accepted one free grading inside a custom test, but not unlimited free grading.

**4. PoC.**
- **Executable:** **10 new practice sessions gave 10/10 free gradings and 10 Groq calls** (stubbed).
- **Negatives:**
  - the same session graded twice returns 403;
  - a free user with no session gets 403.

**5. Devil's advocate.**
1. Validation chain traced.
2. The per-session claim is a real check, but it is the wrong granularity.
3. Path confirmed by execution.
4. Attacker-controlled.
5. Bounds proven unbounded in S.
6. TOCTOU: N/A (the claim is atomic).
7. Contract understood.
8. External input.
9. Executed.
10. Concurrency: N/A.
11. Real: a paid feature for free.
12. Primary control.
13. Applied fully.

**Verdict:** **BUG SEC-03 TRUE POSITIVE** — unlimited free AI essay grading through per-session claims.

## SEC-04 — TRUE POSITIVE (standard)

**Step 0.**
- **Claim:** a public sign-up whose metadata carries a victim's Telegram id stores that id in the unique column `profiles.telegram_id`. The victim's first Telegram sign-in then fails permanently.
  - Live migration 001 (`001:64-79`): any metadata is accepted.
  - Migration 007 (`007:59-60`): a leading-zero form is accepted.
- **Class:** logic / denial of service against a specific account.
- **Threat model:** an anonymous user with the publishable key who knows the victim's numeric Telegram id.

**1. Data flow.**
- Browser → Supabase Auth (direct, `TB1→TB3`).
- `handle_new_user` trigger → `profiles.telegram_id` UNIQUE (`001:54`).
- Victim: `/api/auth/telegram` → `admin.createUser` → the same trigger hits the unique conflict → 500 (`server.js:370-374`).
- `removeUnconfirmedSquatter` searches by e-mail (`server.js:279-293`), so it never finds the squatter.
- Environment: "Confirm email" does not matter, because the profile row is inserted at sign-up whether or not the address is confirmed.

**2. Exploitability.**
- The attacker controls the metadata fully.
- Bounds: 007's text regex `^[0-9]{1,15}$` accepts `0123`, and `::bigint` gives `123`. Proven by execution.
- Race: N/A (the attacker must simply sign up first).

**3. Impact.**
- **Targeted, permanent denial of sign-in** for the victim's main login method. It is not reclaimable without manual DB intervention, which meets the DoS-class criteria (permanent, not self-recovering).
- The squatter's profile also carries the victim's Telegram identity, which is spoofing visible to admins.
- The unique constraint plus the trigger's input rule are the primary controls.

**4. PoC.**
- **Executable:** a squatter `tg_0123@t.me` gets `telegram_id = 123`; the real `tg_123@t.me` then fails with `duplicate key value violates unique constraint "profiles_telegram_id_key"`.
- **Negative:** an unrelated id (456) signs up normally.

**5. Devil's advocate.**
1. Traced from trigger to route.
2. The 007 check is real but bypassable.
3. Confirmed.
4. The attacker controls sign-up metadata.
5. Bounds shown.
6. TOCTOU: N/A.
7. The UNIQUE constraint behaves as documented.
8. External input.
9. Executed.
10. Concurrency: N/A.
11. Real targeted impact. The precondition (knowing the numeric id, victim not yet registered) lowers likelihood; this is reflected as Medium.
12. Primary control.
13. Applied fully.

**Verdict:** **BUG SEC-04 TRUE POSITIVE** — Telegram identity squatting locks the victim out of Telegram sign-in.

## SEC-07 — TRUE POSITIVE (standard)

**Step 0.**
- **Claim:** admin suspension (`profiles.is_suspended`) is meant to cut a user off, but it is checked only at:
  - `start-exam` (`server.js:853`);
  - essay grading (`:1240`);
  - paid AI routes (`lib/entitlements.js:24`).
- It is not checked in `authMiddleware`, `get-exam-questions`, `submit-exam`, `start-practice`, `check-answer`, `grade-answer`, or the practice RPCs.
- **Class:** access control (revocation not enforced).

**1. Data flow.** Browser → Express → service role. Suspension is checked per route, so the routes that omit it are open.

**2. Exploitability.**
- Attacker: a suspended user with a valid JWT. Supabase sessions stay valid after suspension because suspension is an app-level flag.
- Bounds: N/A. Race: N/A.

**3. Impact.**
- After an admin revokes access, the user still loads and submits exams and uses practice and free grading. This is **retained privilege after revocation**: an authorization failure, not robustness.
- Severity is Low, because suspension blocks new exams and the user can only act on their own data.

**4. PoC** (`api-poc.test.mjs`):
- **Executable:** with an in-progress session, a suspended user gets `get-exam-questions` **200** and `submit-exam` **200** (score recorded).
- **Negative:** the suspended user's `start-exam` returns **403**, while the active control user gets 200.

**5. Devil's advocate.**
1. Traced per route.
2. The existing checks were verified and are partial.
3. Confirmed.
4. The JWT is the user's own.
5. Bounds: N/A.
6. TOCTOU: N/A.
7. Supabase does not revoke sessions on an app flag.
8. External input.
9. Executed.
10. Concurrency: N/A.
11. Real but limited.
12. Suspension is the primary moderation control.
13. Applied fully.

**Verdict:** **BUG SEC-07 TRUE POSITIVE** — suspension is not enforced on most routes.

---

## Findings rejected as vulnerabilities

For each of these, Step 0 restates the claim. Every one went through the standard steps and the 13-item checklist. Each still has a hardening recommendation in [13](13-SECURITY-ROADMAP.md).

### SEC-05 — leaked-password protection off: FALSE POSITIVE (hardening)

- **Step 0:** the Supabase Auth HaveIBeenPwned check is disabled on the observed project (advisor).
- **Data flow:** sign-up / password change → Supabase Auth. **Exploitability:** an attacker could stuff known-breached passwords. **Bounds:** N/A.
- **Impact:** defense-in-depth. The primary controls are Supabase's own rate limits and the server-side password rules (`shared/authValidation.js`). Telegram is the main login and is unaffected.
- **PoC:** advisor output (configuration evidence). Gate 4 passes as configuration evidence. **Negative:** server-side rules still reject weak passwords (`tests/unit/auth-validation.test.js`).
- **13 items:**
  1. Traced.
  2. Defensive control present.
  3. No exploit path beyond generic credential stuffing.
  4. External input.
  5. N/A.
  6. N/A.
  7. Supabase contract.
  8. —
  9. Configuration, not a pattern match.
  10. N/A.
  11. Theoretical: needs reused breached passwords.
  12. **Defense-in-depth**.
  13. Applied.
- **Verdict:** **FALSE POSITIVE** — Gate 3 fails (defense-in-depth; primary controls intact).

### SEC-06 — SECURITY DEFINER functions executable by anon: FALSE POSITIVE (hardening)

- **Step 0:** `anon` holds EXECUTE on 14 definer functions (advisor). Local: `anon` → `is_admin()` returns `f`.
- **Data flow:** anon → PostgREST → function. Each function keys on `auth.uid()`:
  - with a NULL uid, practice/exam inserts fail on `user_id NOT NULL`;
  - `get_question_metadata` returns only free, visible metadata;
  - trigger functions error when called directly.
- **Impact:** none demonstrated.
- **13 items:**
  1. Traced per function.
  2. The `auth.uid()` checks are effective.
  3. No exploitable path.
  4. External input.
  5. N/A.
  6. N/A.
  7. Hosted Supabase grants EXECUTE to anon explicitly.
  8. —
  9. Not a pattern match.
  10. N/A.
  11. Theoretical.
  12. Defense-in-depth.
  13. Applied.
- **Verdict:** **FALSE POSITIVE** — Gate 3 fails.

### SEC-08 — notification text rewrite: FALSE POSITIVE (hardening)

- **Step 0:** the UPDATE policy has no column restriction. Reproduced: the owner rewrote `title` and `message`. **Negative:** another user's row is unchanged.
- **Impact:** the user can only alter what they themselves see. There is no cross-user effect and no privilege change.
- **13 items:**
  1. Traced.
  2. The RLS `user_id` check holds.
  3. The path is real.
  4. Self-supplied input.
  5. N/A.
  6. N/A.
  7. Postgres column grants understood.
  8. —
  9. Executed.
  10. N/A.
  11. **Theoretical:** self-only.
  12. Hardening.
  13. Applied.
- **Verdict:** **FALSE POSITIVE** — Gate 3 fails.

### SEC-09 — `/api/auth/log` unthrottled: FALSE POSITIVE (hardening)

- **Step 0:** an authenticated user can write unlimited `success=true` rows (reproduced: 150/150 accepted). **Negative:** anonymous requests get 401.
- **Impact:** forged rows only for the caller's own account. Flooding consumes storage, but the per-row cost is small, and admins can blacklist or suspend. That is operational.
- **Bounds:** unbounded per call count; storage grows linearly (Gate 5 passes as a fact, not as an impact).
- **13 items:**
  1. Traced.
  2. Auth enforced.
  3. Real path.
  4. Self only.
  5. Linear growth.
  6. N/A.
  7. Express contract.
  8. —
  9. Executed.
  10. N/A.
  11. **Operational**.
  12. Logging is defense-in-depth.
  13. Applied.
- **Verdict:** **FALSE POSITIVE** — Gate 3 fails.

### SEC-10 — per-instance limits and IP blacklist: FALSE POSITIVE (not demonstrable)

- **Step 0:** without `REDIS_URL`, the limits multiply across instances, and the blacklist is empty on cold start and ignores errors.
- **Environment:** whether `REDIS_URL` is set, and how many instances run, was not observable (Vercel settings are off-limits). **No PoC against the deployment is possible.**
- **Impact:** rate limits and the blacklist are defense-in-depth. Authentication and authorization are the primary controls.
- **13 items:**
  1. Traced.
  2. Fallback present.
  3. Exploit path not confirmable.
  4. —
  5. N/A.
  6. N/A.
  7. `express-rate-limit` memory store semantics understood.
  8. Internal configuration.
  9. Not confirmed beyond code.
  10. Multiple instances not proven.
  11. Theoretical.
  12. Defense-in-depth.
  13. Applied.
- **Verdict:** **FALSE POSITIVE** — Gates 3, 4 and 6 fail. It is kept as a configuration risk to check.

### SEC-11 — CSP `'unsafe-inline'`: FALSE POSITIVE (hardening)

- **Step 0:** a weak CSP while tokens sit in localStorage.
- **Data flow:** no script-injection sink was found. `MathText` escapes text and KaTeX runs with `trust:false`; markdown is rendered without raw HTML.
- **13 items:**
  1. Sinks traced.
  2. Escaping present.
  3. **No injection path**.
  4. Admin-authored or escaped data.
  5. N/A.
  6. N/A.
  7. KaTeX/react-markdown contracts.
  8. Admin content is trusted-ish.
  9. Not a pattern match.
  10. N/A.
  11. Theoretical.
  12. Defense-in-depth.
  13. Applied.
- **Verdict:** **FALSE POSITIVE** — Gate 2 fails.

### SEC-12 — KaTeX GHSA-238p-pmpm-9mq7: FALSE POSITIVE (dependency hygiene)

- **Step 0:** the advisory needs a pre-existing prototype pollution to bypass `trust`. No pollution primitive was found in the client code (no deep-merge of untrusted JSON found).
- **13 items:**
  1. Traced.
  2. —
  3. **No path**.
  4. —
  5. N/A.
  6. N/A.
  7. Advisory precondition read.
  8. —
  9. Version match only.
  10. N/A.
  11. Theoretical.
  12. —
  13. Applied.
- **Verdict:** **FALSE POSITIVE** — Gate 2 fails. Upgrading is still recommended.

### SEC-13 to SEC-21 — hardening items (compact checklist)

These were registered as hardening or informational items, not as vulnerability claims. They were run through the same checklist to confirm that classification.

| Item | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 |
|---|---|---|---|---|---|---|---|---|---|
| Step 0 claim | attempt-cap race in `check_practice_answer` (`001:655`) | default `GRANT ALL` | `supabaseAdmin` fallback | health error text | key in URL; raw AI logs | unbounded `p_limit`, no UUID check | derived Telegram password; 24 h replay | admin actions unaudited | CORS outside production |
| 1 Validation chain | traced | traced | traced | traced | traced | traced | traced | traced | traced |
| 2 Defensive pattern | cap exists, unlocked | RLS forced on all tables | Telegram route guards (`:319`) | only when unhealthy | key server-side | 200-id cap in Express | HMAC + freshness | ledger for renewals | Bearer auth |
| 3 Exploitable path | yes (concurrency) | **no current table** | **needs missing secret** | yes | **needs log access** | yes | **needs service key / captured payload** | yes (admin) | **no credential to ride** |
| 4 Data source | user | — | config | DB client | config | user | secret / user | admin | browser |
| 5 Bounds | > 3 attempts possible | N/A | N/A | N/A | N/A | p_limit unbounded | 24 h window | N/A | N/A |
| 6 TOCTOU | yes, no `FOR UPDATE` | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| 7 API contract | plpgsql row reads | Postgres default ACLs | supabase-js | supabase-js errors | Gemini accepts a header | PostgREST | GoTrue password grant | Postgres triggers | `cors` package |
| 8 Internal vs external | external | internal | internal | internal | internal | external | internal secret | trusted admin | external |
| 9 Pattern vs analysis | analysed | analysed | analysed | analysed | analysed | analysed | analysed | analysed | analysed |
| 10 Concurrency proven | plausible, not executed | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| 11 Real impact | none beyond SEC-01 | latent | latent | minimal | latent | operational | requires a stronger compromise | repudiation | none |
| 12 Primary vs DiD | DiD | DiD | DiD | — | DiD | robustness | design | DiD | DiD |
| 13 Applied | yes | yes | yes | yes | yes | yes | yes | yes | yes |
| **Verdict** | **FP** (G3) | **FP** (G2, G3) | **FP** (G2, G3, G6) | **FP** (G3) | **FP** (G2, G3) | **FP** (G3) | **FP** (G2, G3) | **FP** (G3) | **FP** (G2, G3) |

PoC evidence for the hardening items is the cited code. Concurrency for SEC-13 was not executed; the item is retained for completeness only.

## Exploit-chain check

The skill requires checking whether rejected findings combine into a viable attack.

- **SEC-10 + SEC-02 / SEC-03:** per-instance limits amplify the AI cost abuse. This raises the impact of true positives SEC-02 and SEC-03; it does not create a new bug.
- **SEC-13 + SEC-01:** no added capability.
- **SEC-14 + a future migration:** a latent chain, recorded in the roadmap (CI check for RLS).
- **SEC-11 + any future XSS:** token theft. Latent.
- **SEC-15 + SEC-10:** a missing secret silently disables the blacklist and logging. Configuration risk; recorded.

No combination of rejected findings yields a new exploitable vulnerability today.
