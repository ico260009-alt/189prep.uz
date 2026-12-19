# 15 — fp-check verification record

**Purpose:** this record documents the false-positive verification for every finding in [04-SECURITY-FINDINGS](04-SECURITY-FINDINGS.md). It follows the `fp-check` skill (Trail of Bits, plugin 1.0.5): Step 0, routing, Phases 1–5, the 13-item devil's-advocate checklist, the six gates, then a TRUE POSITIVE / FALSE POSITIVE verdict.

**Why this document exists:** the first version of the audit used the fp-check *method* only loosely and claimed "gates applied by hand" without recording them. This record replaces that claim. Where it changes an earlier conclusion, 01, 04, 12 and 14 have been updated to match.

## How it was run

| Finding | Route | Phase 1 (data flow) | Phase 2 (exploitability) | Phase 4 (PoC) |
|---|---|---|---|---|
| SEC-01 | **Deep**: cross-component (Express → PostgREST → SECURITY DEFINER → submit), logic bug | `fp-check:data-flow-analyzer` agent | `fp-check:exploitability-verifier` agent | Pseudocode + executable DB PoC + negatives |
| SEC-02 … SEC-21 | Standard: single component, clear claim | Auditor | Auditor | Pseudocode + executable PoC (or attempt) + negative, for every finding; exceptions are justified per finding |
| SEC-22 | Standard (documentation-consistency claim) | Auditor | Auditor | Pseudocode + evidence; not executable (no attack path to execute) |

- **Phases 3 and 5 and the gate review** were done by the auditor. The skill reserves these for the orchestrator; they are not delegated.
- **The `fp-check:poc-builder` agent was not used.** The auditor wrote the PoCs directly on the project's own harnesses:
  - `tests/db/pg.js`: real Postgres plus every migration;
  - `tests/api/fakeSupabase.js`: offline Express, with AI providers stubbed, so no request leaves the machine;
  - direct imports of `lib/telegramAuth.js` and the installed `katex`.
- **PoC suites** stay in the session scratchpad and are not committed (brief §15). There are **47 tests, all passing**:

| File | Harness | Tests | Covers |
|---|---|---|---|
| `audit-poc.test.mjs` | real Postgres | 13 | SEC-01 (+ variants, SEC-01b), SEC-04, SEC-06 (local), SEC-08, negatives |
| `db-poc2.test.mjs` | real Postgres (+ two concurrent connections) | 11 | SEC-06 (hosted-style grants), SEC-13 (race), SEC-14, SEC-18 (refutation), SEC-20, negatives |
| `api-poc.test.mjs` | offline Express | 9 | SEC-02, SEC-03, SEC-07, SEC-09, negatives |
| `api-poc-prod.test.mjs` | offline Express, production mode | 7 | SEC-10 (cold-start blacklist), SEC-17, SEC-18, SEC-21 negative |
| `api-poc-misconfig.test.mjs` | Express with a missing service key, a non-production mode and an unreachable DB | 3 | SEC-15, SEC-16, SEC-21 |
| `unit-poc.test.mjs` | library calls | 4 | SEC-11, SEC-12, SEC-19 |

- "**Executable PoC (attempt)**" means the exploit was run and the result recorded. For false positives, the attempt shows *where* the attack stops.

**Corrections produced by this round** (applied to [04](04-SECURITY-FINDINGS.md)):
- **SEC-18:** the claim "`p_limit` is unbounded in SQL" was **wrong**. `generate_random_practice_session` rejects values over 200 (`003:175-177`; PoC: `1000000` → "Invalid question count requested").
- **SEC-13:** the race is **real**. Two overlapping calls left `attempt_count = 4`, past the cap of 3. It is still rejected as a vulnerability (no impact beyond SEC-01).
- **SEC-11:** KaTeX escapes every tested payload (`\href{javascript:…}`, raw `<img onerror>`, `\htmlData`, `\url{javascript:…}`).
- **SEC-12:** the advisory is real *only* after prototype pollution. With `Object.prototype.trust = true` simulated, `\href{javascript:…}` renders a live link; without it, it is safe.
- **SEC-10:** the cold-start gap is real. The first request from a blacklisted IP got 200; after the background refresh it got 403.

## Results

**TRUE POSITIVES: 5. FALSE POSITIVES (as vulnerabilities): 17**, including SEC-22, which is a documentation inconsistency, not an attack path. The 16 rejected security conditions stay in the register as hardening recommendations.

| ID | Verdict | Severity | One-line reason |
|---|---|---|---|
| SEC-01 | **TRUE POSITIVE** | High | Answer keys of a live (and of a not-yet-open) exam are readable through practice RPCs |
| SEC-02 | **TRUE POSITIVE** | Medium | A non-admin can call the admin-only Gemini import endpoints |
| SEC-03 | **TRUE POSITIVE** | Medium | Unlimited AI essay grading (a paid feature) for free users |
| SEC-04 | **TRUE POSITIVE** | Medium | Permanent, targeted Telegram sign-in lock-out by identity squatting |
| SEC-07 | **TRUE POSITIVE** | Low | Suspended users keep exam and practice capabilities |
| SEC-05 | FALSE POSITIVE (hardening) | — | Gate 3: defense-in-depth against credential stuffing; primary controls intact |
| SEC-06 | FALSE POSITIVE (hardening) | — | Gates 3/4: even with hosted-style grants, anon gets nothing but public metadata |
| SEC-08 | FALSE POSITIVE (hardening) | — | Gate 3: a user can only alter text shown to themselves |
| SEC-09 | FALSE POSITIVE (hardening) | — | Gate 3: forged rows only for the caller's own account; flooding is operational |
| SEC-10 | FALSE POSITIVE (hardening) | — | Gates 3/6: cold-start gap shown locally, but the blacklist is defense-in-depth and deployment settings are unknown |
| SEC-11 | FALSE POSITIVE (hardening) | — | Gate 2: no script-injection sink; payloads are escaped |
| SEC-12 | FALSE POSITIVE (dependency hygiene) | — | Gate 2: needs a prototype-pollution primitive; none found |
| SEC-13 | FALSE POSITIVE (hardening) | — | Gate 3: the race is real but gives nothing beyond SEC-01 |
| SEC-14 | FALSE POSITIVE (latent) | — | Gate 2: every current table has forced RLS |
| SEC-15 | FALSE POSITIVE (latent) | — | Gates 2/6: needs a missing production secret |
| SEC-16 | FALSE POSITIVE (hardening) | — | Gate 3: leaks only a generic client error string ("TypeError: fetch failed") |
| SEC-17 | FALSE POSITIVE (hardening) | — | Gate 2: needs access to server or proxy logs |
| SEC-18 | FALSE POSITIVE (partly refuted) | — | Gate 3: the `p_limit` claim is refuted; the remainder is a generic 500 |
| SEC-19 | FALSE POSITIVE (design) | — | Gate 2: needs the service key or a captured fresh payload |
| SEC-20 | FALSE POSITIVE (hardening) | — | Gate 3: a repudiation gap for trusted admins, not an exploit |
| SEC-21 | FALSE POSITIVE (latent) | — | Gates 2/3: the origin is reflected but no credential is allowed; production does not reflect |
| SEC-22 | FALSE POSITIVE (needs information) | — | Gate 2: a documentation inconsistency, not an attack path |

**Effect on the report:** the earlier "11 confirmed vulnerabilities" becomes **5 true positives**: 1 High, 3 Medium, 1 Low.

## Gate review (all findings)

- **P** = pass, **F** = fail.
- **N/A** = no arithmetic condition is involved, so the gate is recorded as satisfied (the skill's "or marked N/A").
- For a false positive, Gate 4 is **F** when the executed attempt did not reach a security impact.

| Gate | 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 | 09 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 Process | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P | P |
| 2 Reachability | P | P | P | P | P | P | P | P | P | P | **F** | **F** | P | **F** | **F** | P | **F** | P | **F** | P | **F** | **F** |
| 3 Real impact | P | P | P | P | **F** | **F** | P | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** | **F** |
| 4 PoC validation | P | P | P | P | **F** | **F** | P | P | P | P | **F** | **F** | P | P | P | P | P | **F** | P | P | P | **F** |
| 5 Math bounds | P | N/A | P | P | N/A | N/A | N/A | N/A | P | N/A | N/A | N/A | P | N/A | N/A | N/A | N/A | **F** | P | N/A | N/A | N/A |
| 6 Environment | P | P | P | P | P | P | P | P | P | **F** | **F** | P | P | P | **F** | P | P | P | P | P | P | P |
| **Verdict** | **TP** | **TP** | **TP** | **TP** | FP | FP | **TP** | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP | FP |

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

**Variant SEC-01b, gated separately** (key of a scheduled test read *before it opens*, no exam involved):
- Phase 1–3 are shared with SEC-01. The same sink is `check_practice_answer`, reached through the same admission branches. The extra cross-reference is that `can_access_test()` (`001`) ignores `available_from`/`available_until`. The impact is disclosure before the window opens, and the failed control is primary: the schedule.
- Phase 4: the `VARIANT SEC-01b` test above is the executable PoC. Its negative is that `create_exam_session` is correctly refused before `available_from`, so only the practice path leaks.
- Phase 5: items 1–13 are as for SEC-01. Item 6 (TOCTOU) is N/A: there is no time window, because the test is simply not open yet.
- Gates: 1 Process P, 2 Reachability P, 3 Real impact P, 4 PoC validation P, 5 Math bounds N/A, 6 Environment P.
- **BUG SEC-01b TRUE POSITIVE** (variant of SEC-01). The fix is migration 008 (schedule seal), and it was re-verified after the fix in `docs/security-remediation/evidence/fp-check-sec01/`.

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
- API contract: `authMiddleware` only verifies the JWT and sets `req.user`. It makes no role decision, so a role check would have to be in the route.
- Cross-references: a variant search of the Express routes found no other admin-only route served without a role check. The other admin writes go through PostgREST, where `is_admin()` RLS applies. `/parse-pdf` is not routed on Vercel (SEC-17).

**2. Exploitability.**
- The attacker controls the image body.
- Bounds: N/A. The rate limit caps volume per account, but accounts are free (Telegram accounts are pre-confirmed).
- Race: N/A.
- Adversarial: "the endpoints are hidden in the admin UI" fails, because the attacker calls the API directly. "The edge function checks admin" fails, because that function is not deployed; Express is the live path. "`aiLimiter` stops abuse" fails, because it limits rate per account, not who may call.

**3. Impact.**
- This is a **privilege escalation** to an admin-only capability, with real cost: platform-paid Gemini calls and quota exhaustion that denies the admin import.
- The role check is the primary control and it is missing.

**4. PoC** (`api-poc.test.mjs`):
- **Pseudocode:**
  ```
  student JWT -> POST /api/detect-boxes {pageBase64}   -> authMiddleware ok -> aiLimiter ok -> Gemini -> 200
  student JWT -> POST /api/parse-cropped {imageBase64} -> same
  (no is_admin / role check anywhere in server.js)
  ```
- **Executable:** a non-admin gets **200 from both endpoints, with 2 Gemini calls** (stubbed provider).
- **Negative:** an anonymous caller gets 401 with 0 Gemini calls.
- **Verification:** the tests pass. They show attacker control (the request body), the trigger (a non-admin JWT) and the impact (paid Gemini calls). The negative test shows the only precondition: a valid account.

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

**Gates:** 1 Process P, 2 Reachability P, 3 Real impact P, 4 PoC validation P, 5 Math bounds N/A, 6 Environment P.

**Verdict:** **BUG SEC-02 TRUE POSITIVE** — no admin check on the Gemini import endpoints.

## SEC-03 — TRUE POSITIVE (standard)

**Step 0.**
- **Claim:** the paid "Essay Review" capability is refused to free users without a session (existing test `server.test.js:181`). But `authorizeEssayGrading` grants one free grading *per session*, and free users can create unlimited practice sessions that contain an essay question (`server.js:1259-1263, 1279-1291`; `003:206-236` has no cap).
- **Class:** logic / entitlement bypass.

**1. Data flow.**
- Browser → Express (service role) → Groq.
- Validation: session ownership; an essay question must be present; the `essay_graded_at` claim is atomic per session.
- No per-user quota exists in SQL or Express.
- API contract: `authorizeEssayGrading` (`server.js:1259-1291`) promises one grading per *session*, enforced by an atomic `essay_graded_at` claim. It makes no promise per user.
- Environment: `aiLimiter` (30 per 15 min, per user, per instance) is the only other limit. Vercel adds nothing.
- Cross-references: the only caller is `/api/grade-essay`. The existing tests (`server.test.js:181`, `:225-230`) cover the paid page and the one-per-session rule, not repeated sessions.

**2. Exploitability.**
- The attacker controls the essay text and session creation.
- Bounds: a free user gets 1 grading per session and S sessions are unbounded, so gradings = S (bounded only by the per-instance `aiLimiter`, 30 per 15 min).
- Race: N/A.
- Adversarial: "one grading per session is intended" is true, but that design never contemplated unlimited sessions; the paid page refusal (`:181`) shows free users are not meant to have the feature. "`aiLimiter` bounds it" holds only per 15 min, and new accounts are free.

**3. Impact.**
- **Privilege escalation** to a paid feature, plus Groq cost.
- The per-user entitlement is the primary control; the per-session claim was designed for exams and is not a substitute.
- The existing test `server.test.js:225-230` deliberately allows one grading per practice session. The design accepted one free grading inside a custom test, but not unlimited free grading.

**4. PoC.**
- **Pseudocode:**
  ```
  for i in 1..N:
      sid = create_practice_session([essay_question_id])      # free user, unlimited
      POST /api/grade-essay {sessionId: sid, essay: text_i}   # one free claim per sid -> Groq call
  Attacker controls: number of sessions, essay text
  ```
- **Executable:** **10 new practice sessions gave 10/10 free gradings and 10 Groq calls** (stubbed).
- **Negatives:**
  - the same session graded twice returns 403;
  - a free user with no session gets 403.
- **Verification:** the tests pass. They show attacker control (session count and essay text), the trigger, and the impact (10 paid gradings). The negatives show the per-session claim works as designed, so the gap is its granularity.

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

**Gates:** 1 Process P, 2 Reachability P, 3 Real impact P, 4 PoC validation P, 5 Math bounds P (gradings = S, unbounded in S), 6 Environment P.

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
- API contract: Supabase's public `signUp` accepts arbitrary `options.data`, and it lands in `raw_user_meta_data`, which the trigger trusts.
- Cross-references:
  - `handle_new_user` is the only writer of `telegram_id` at sign-up.
  - `removeUnconfirmedSquatter` is the only recovery path, and it misses this case.
  - On the observed project, 007 is not applied (SEC-22), so the wider 001 rule may be the live one.

**2. Exploitability.**
- The attacker controls the metadata fully.
- Bounds: 007's text regex `^[0-9]{1,15}$` accepts `0123`, and `::bigint` gives `123`. Proven by execution.
- Race: N/A (the attacker must simply sign up first).
- Adversarial: "007 validates the format" fails, because the leading-zero form passes and casts to the same number. "The squatter cleanup removes it" fails, because the lookup is by e-mail. "The victim can retry" fails, because every retry hits the same constraint.

**3. Impact.**
- **Targeted, permanent denial of sign-in** for the victim's main login method. It is not reclaimable without manual DB intervention, which meets the DoS-class criteria (permanent, not self-recovering).
- The squatter's profile also carries the victim's Telegram identity, which is spoofing visible to admins.
- The unique constraint plus the trigger's input rule are the primary controls.

**4. PoC.**
- **Pseudocode:**
  ```
  attacker: supabase.auth.signUp({email: "tg_0123@t.me" (or any e-mail on 001), password,
                                  options: {data: {telegram_id: "0123" (or "123")}}})
            -> handle_new_user -> profiles.telegram_id = 123
  victim (Telegram id 123): POST /api/auth/telegram (valid signature)
            -> admin.createUser(tg_123@t.me) -> trigger -> UNIQUE(telegram_id) violation -> 500, every time
  ```
- **Executable** (`audit-poc.test.mjs`, test `A1 (007)`): a squatter `tg_0123@t.me` gets `telegram_id = 123`; the real `tg_123@t.me` then fails with `duplicate key value violates unique constraint "profiles_telegram_id_key"`.
- **Negative:** an unrelated id (456) signs up normally.
- **Verification:** the tests pass. They show attacker control (sign-up metadata), the trigger (the victim's sign-in) and the impact (a unique-constraint failure on every attempt). The negative shows the precondition: the attacker must claim the id first.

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

**Gates:** 1 Process P, 2 Reachability P, 3 Real impact P, 4 PoC validation P, 5 Math bounds P (`0123` → 123 proven), 6 Environment P.

**Verdict:** **BUG SEC-04 TRUE POSITIVE** — Telegram identity squatting locks the victim out of Telegram sign-in.

## SEC-07 — TRUE POSITIVE (standard)

**Step 0.**
- **Claim:** admin suspension (`profiles.is_suspended`) is meant to cut a user off, but it is checked only at:
  - `start-exam` (`server.js:853`);
  - essay grading (`:1240`);
  - paid AI routes (`lib/entitlements.js:24`).
- It is not checked in `authMiddleware`, `get-exam-questions`, `submit-exam`, `start-practice`, `check-answer`, `grade-answer`, or the practice RPCs.
- **Class:** access control (revocation not enforced).

**1. Data flow.**
- Trust boundary: browser → Express → service role. Suspension is checked per route, so the routes that omit it are open.
- API contract: `authMiddleware` checks only the JWT. Supabase Auth does not know about `is_suspended`, so tokens and refresh tokens stay valid.
- Environment: no Vercel or Supabase setting adds a suspension check.
- Cross-references: the routes listed in Step 0 and the practice RPCs (`003:206-236`, `001:636-703`), which run as the user with no suspension check.

**2. Exploitability.**
- Attacker: a suspended user with a valid JWT. Supabase sessions stay valid after suspension because suspension is an app-level flag.
- Bounds: N/A. Race: N/A.
- Adversarial: "the JWT expires" fails, because the refresh token renews it and suspension does not revoke it. "Start-exam is blocked" holds only for new exams; an exam already in progress continues.

**3. Impact.**
- After an admin revokes access, the user still loads and submits exams and uses practice and free grading. This is **retained privilege after revocation**: an authorization failure, not robustness.
- Severity is Low, because suspension blocks new exams and the user can only act on their own data.
- Primary vs defense-in-depth: suspension is the **primary** moderation control, and it is not enforced on these routes.

**4. PoC** (`api-poc.test.mjs`):
- **Pseudocode:**
  ```
  user U starts exam E; admin sets profiles.is_suspended = true for U
  U: POST /api/get-exam-questions {sessionId: E}   -> 200 (no suspension check)
  U: POST /api/submit-exam {sessionId: E, answers} -> 200, score stored
  U: POST /api/start-practice / check-answer       -> served (no check in route or RPC)
  ```
- **Executable:** with an in-progress session, a suspended user gets `get-exam-questions` **200** and `submit-exam` **200** (score recorded).
- **Negative:** the suspended user's `start-exam` returns **403**, while the active control user gets 200.
- **Verification:** the tests pass. They show the precondition (a valid token after suspension) and the impact (exam loaded and submitted). The negative shows the one route that does check.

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

**Gates:** 1 Process P, 2 Reachability P, 3 Real impact P, 4 PoC validation P, 5 Math bounds N/A, 6 Environment P.

**Verdict:** **BUG SEC-07 TRUE POSITIVE** — suspension is not enforced on most routes.

---

## Findings rejected as vulnerabilities (SEC-05 … SEC-22)

**What each record contains**
- Step 0 and Phases 1–5.
- Phase 4 always has a pseudocode PoC, an executable PoC or attempt (or a justified skip), a negative PoC, and a PoC verification.

**How to read Phase 5:** the 13 devil's-advocate items are answered on one line, numbered as in `false-positive-patterns.md`:
1. validation chain
2. defensive patterns
3. exploitable path
4. data source
5. bounds
6. TOCTOU
7. API contract
8. internal vs external
9. pattern vs analysis
10. concurrency
11. real impact
12. primary vs defense-in-depth
13. rigour

Each item still has a hardening recommendation in [13](13-SECURITY-ROADMAP.md).

### SEC-05 — leaked-password protection disabled: FALSE POSITIVE

- **Step 0.**
  - **Claim:** Supabase Auth does not reject passwords that appear in breach corpora on the observed project (advisor). The attacker could then sign in with a victim's reused, breached password.
  - **Class:** authentication weakness (configuration).
- **Phase 1.**
  - **Data flow:** sign-up or password change → Supabase Auth (TB1→TB3). Sign-in: password grant → GoTrue.
  - **Contracts:** the HIBP check is a GoTrue option; rate limiting on the password grant is GoTrue's.
  - **Environment:** the server-side password rules apply to `/api/auth/register` (`shared/authValidation.js`). Telegram sign-in is unaffected.
  - **Cross-references:** there is no other password path in `server.js`.
- **Phase 2.**
  - **Control:** the attacker chooses the credentials tried. **Bounds:** N/A. **Race:** N/A.
  - **Adversarial:** this needs a victim who reused a breached password *and* a successful guess within GoTrue's rate limits. The setting reduces this risk but does not create it.
- **Phase 3 (real impact vs operational robustness).** Credential stuffing is a real class of attack, but this setting is **defense-in-depth**. The primary controls are intact: password rules, GoTrue rate limits, and Telegram as the main login.
- **Phase 4.**
  - **Pseudocode:** `for (email, pw) in breach_list: POST /auth/v1/token?grant_type=password {email, pw}` → succeeds only where a user reused `pw`.
  - **Executable: skipped, with justification.** The only place to test this is the live Supabase Auth of the production project. Signing up or brute-forcing there is forbidden (rules of engagement: no real-user data, no active testing of production), and the local stub has no GoTrue. The evidence is the advisor output (read-only).
  - **Negative:** server-side validation still rejects weak passwords (`tests/unit/auth-validation.test.js`, passing in the 273-test suite).
  - **Verification:** the configuration is confirmed; no exploit is demonstrated.
- **Phase 5.**
  1. traced
  2. password rules present
  3. path exists only via generic stuffing
  4. external input
  5. N/A
  6. N/A
  7. GoTrue contract understood
  8. external
  9. configuration evidence, not a pattern match
  10. N/A
  11. theoretical for this app
  12. **defense-in-depth**
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, **4 F**, 5 N/A, 6 P.
- **Verdict:** **SEC-05 FALSE POSITIVE** — a defense-in-depth setting; primary authentication controls are intact.

### SEC-06 — SECURITY DEFINER functions executable by `anon`: FALSE POSITIVE

- **Step 0.**
  - **Claim:** on hosted Supabase, `anon` can EXECUTE 14 definer functions (advisor), so anonymous users can run privileged code.
  - **Class:** access control (privilege configuration).
- **Phase 1.**
  - **Data flow:** anon → PostgREST `/rpc/*` → function running as postgres.
  - **Contracts:** each function either:
    - keys on `auth.uid()`, which is NULL for anon (inserts fail on `test_sessions.user_id NOT NULL`, `001:134`);
    - raises "Not authenticated" (`create_exam_session`);
    - returns only free, visible data (`get_question_metadata` via `can_access_test`).
    
    Trigger functions cannot be called directly.
  - **Environment:** RLS does not apply inside definer functions; the checks above are the controls.
  - **Cross-references:** the advisor list was compared with the migrations.
- **Phase 2.** Attacker control: function arguments. Bounds: N/A. Race: N/A. Adversarial: "anon reaches privileged code" is true, but every function body refuses to act or returns only public data.
- **Phase 3 (real impact vs operational robustness).** No information disclosure or privilege escalation. A hardening gap (least privilege).
  - **Primary vs defense-in-depth:** the checks inside each function are the primary control and hold. Revoking EXECUTE from anon would be defense-in-depth.
- **Phase 4.**
  - **Pseudocode:** `anon: POST /rest/v1/rpc/<fn>` for each listed function → observe the result.
  - **Executable attempt** (`db-poc2.test.mjs`, with EXECUTE granted to anon as hosted Supabase does):
    - `create_exam_session` → "Not authenticated"
    - `create_practice_session` and `generate_random_practice_session` → NOT NULL violation on `user_id`
    - `check_practice_answer` → "Invalid or expired or unauthorized session"
    - `get_question_metadata` → metadata of a **free, visible** test only, which anon can already see through `mock_tests`
    - a trigger function → "trigger functions can only be called as triggers"
    - no session rows were created.
  - **Negative:** an authenticated user calls `create_practice_session` successfully.
  - **Verification:** the attempt shows the attack stops inside each function.
- **Phase 5.**
  1. traced per function
  2. `auth.uid()` checks effective
  3. **no harmful path**
  4. external
  5. N/A
  6. N/A
  7. hosted ACL behaviour modelled
  8. external
  9. executed
  10. N/A
  11. none
  12. hardening
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, **4 F**, 5 N/A, 6 P.
- **Verdict:** **SEC-06 FALSE POSITIVE** — anon reaches the functions but gets nothing beyond public metadata.

### SEC-08 — users can rewrite their own notifications: FALSE POSITIVE

- **Step 0.** **Claim:** the UPDATE policy on `notifications` has no column restriction (`001:436-437`), so the owner can change `title`/`message`. **Class:** access control (column level).
- **Phase 1.**
  - **Data flow:** user → PostgREST UPDATE → RLS `auth.uid() = user_id`.
  - **Contract:** `GRANT ALL` allows every column (`001:333`).
  - **Environment:** RLS confines the update to the user's own rows.
  - **Cross-references:** notifications are only displayed back to the same user (`AdminNotifications.jsx` creates them; the user views their own).
- **Phase 2.** The attacker controls the new text of their own rows only. Bounds: N/A. Race: N/A. Adversarial: there is no cross-user effect.
- **Phase 3 (real impact vs operational robustness).** Self-only. It could be used to fake an "admin message" in a screenshot, which is social, not technical.
  - **Primary vs defense-in-depth:** RLS row ownership is the primary control and holds. A column restriction would be defense-in-depth.
- **Phase 4.**
  - **Pseudocode:** `PATCH /rest/v1/notifications?user_id=eq.<me> {title:"forged"}` → 204.
  - **Executable** (`audit-poc.test.mjs`): the owner's update succeeded and `title = 'forged'`.
  - **Negative:** updating another user's notification leaves it unchanged.
  - **Verification:** the reach is limited to the user's own rows.
- **Phase 5.**
  1. traced
  2. RLS row check holds
  3. path real but self-only
  4. self-supplied
  5. N/A
  6. N/A
  7. Postgres column privileges
  8. external
  9. executed
  10. N/A
  11. **no real impact**
  12. hardening
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, 4 P, 5 N/A, 6 P.
- **Verdict:** **SEC-08 FALSE POSITIVE** — self-only tampering.

### SEC-09 — `/api/auth/log` unthrottled: FALSE POSITIVE

- **Step 0.**
  - **Claim:** an authenticated user can write unlimited `login_logs` rows marked `success=true` (`server.js:474-481`).
  - **Class:** logging integrity / resource use.
- **Phase 1.**
  - **Data flow:** user → Express (`authMiddleware`, no limiter) → `logLoginAttempt` → `supabaseAdmin` insert.
  - **Contracts:** the row's `user_id` is the caller's.
  - **Environment:** the Vercel invocation cost per call; no limiter.
  - **Cross-references:** there is no other writer of `client_auth`.
- **Phase 2.** The attacker controls only the timing of calls. Bounds: rows grow linearly with calls (one row per call). Race: N/A. Adversarial: the attacker cannot write rows for other users.
- **Phase 3 (real impact vs operational robustness).** Forged entries affect only the caller's own history. Flooding is an operational cost: storage and noise.
  - **Primary vs defense-in-depth:** authentication on the endpoint is the primary control and holds. Throttling is defense-in-depth.
- **Phase 4.**
  - **Pseudocode:** `loop: POST /api/auth/log (my JWT)` → +1 row each.
  - **Executable** (`api-poc.test.mjs`): 150 of 150 calls were accepted and 150 rows written.
  - **Negative:** anonymous calls get 401.
  - **Verification:** confirms unlimited self-rows.
- **Phase 5.**
  1. traced
  2. auth enforced
  3. path real
  4. self
  5. linear
  6. N/A
  7. Express
  8. external
  9. executed
  10. N/A
  11. **operational**
  12. logging is defense-in-depth
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, 4 P, 5 P, 6 P.
- **Verdict:** **SEC-09 FALSE POSITIVE** — operational and self-only.

### SEC-10 — rate limits and IP blacklist per instance: FALSE POSITIVE

- **Step 0.**
  - **Claim:**
    - without `REDIS_URL`, limits multiply across instances;
    - the IP blacklist is empty on a cold instance and fails open on errors (`lib/ipBlacklist.js:12, 21, 39`).
  - **Class:** defense-in-depth control weakness.
- **Phase 1.**
  - **Data flow:** request → `ipBlacklistMiddleware` (cached `Set`, refreshed in the background) → route limiter (memory store).
  - **Contracts:** the `express-rate-limit` memory store is per process.
  - **Environment:** the Vercel instance count and `REDIS_URL` are unknown (not observable).
  - **Cross-references:** the same blacklist cache is used for every route.
- **Phase 2.**
  - **Control:** the attacker controls the request timing; the IP comes via `X-Forwarded-For`, trusted for one hop.
  - **Bounds:** with k instances, the effective limit is k × the configured limit (k unknown).
  - **Race:** the cold-start window lasts until the first refresh resolves.
  - **Adversarial:** an attacker cannot choose which instance serves them or force a cold start. The gap is opportunistic, and the blacklist was never the control that keeps an IP out of data it may not read.
- **Phase 3 (real impact vs operational robustness).**
  - The blacklist and limits are **defense-in-depth**; authentication and authorization are primary.
  - The real effect is that admins may believe an IP is blocked when it is not, which widens SEC-02 and SEC-03 cost abuse.
- **Phase 4.**
  - **Pseudocode:** a cold instance receives a request from a blacklisted IP → the `Set` is empty → served. Later requests are blocked.
  - **Executable substitute (local)** (`api-poc-prod.test.mjs`): a blacklisted IP's first request on a fresh process got **200**; after the refresh, **403**.
  - **Per-instance multiplication against the deployment: skipped, with justification.** It needs Vercel production traffic or settings, which are off-limits.
  - **Negative:** an unlisted IP is never blocked.
  - **Verification:** the cold-start gap is confirmed locally.
- **Phase 5.**
  1. traced
  2. fallback present
  3. path real (cold start)
  4. header supplied by Vercel
  5. k unknown
  6. N/A
  7. memory-store semantics
  8. external
  9. executed
  10. instance concurrency not proven
  11. weakens defense-in-depth
  12. **defense-in-depth**
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, 4 P, 5 N/A, **6 F** (deployment unknown).
- **Verdict:** **SEC-10 FALSE POSITIVE** — a real weakness in a defense-in-depth control; not an exploitable vulnerability on its own.

### SEC-11 — CSP allows `'unsafe-inline'`: FALSE POSITIVE

- **Step 0.**
  - **Claim:** the weak CSP (`vercel.json:24`) would let an XSS steal the localStorage session.
  - **Class:** injection (XSS) mitigation.
- **Phase 1.**
  - **Data flow:** question, notification or essay text → `MathText`: KaTeX `renderToString` (default `trust:false`) for math; `escapeHtml` for text (`MathText.jsx:5, 159-173`). `react-markdown` without raw HTML.
  - **Contracts:** KaTeX escapes text and refuses `\href`/`\url` with `javascript:` unless trusted.
  - **Environment:** a CSP is present, but weak.
  - **Cross-references:** there is no other `dangerouslySetInnerHTML` with unescaped input.
- **Phase 2.** The attacker can control text (admins author questions; users author essays and names). Bounds: N/A. Race: N/A. Adversarial: the payloads tried below are neutralised.
- **Phase 3 (real impact vs operational robustness).** Without an injection sink, the CSP setting is **defense-in-depth**.
  - **Primary vs defense-in-depth:** output escaping (`escapeHtml`, KaTeX `trust:false`) is the primary control and holds. The CSP is the defense-in-depth backstop.
- **Phase 4.**
  - **Pseudocode:** render `\href{javascript:alert(1)}{x}` or `<img src=x onerror=…>` through MathText → look for live markup.
  - **Executable attempt** (`unit-poc.test.mjs`): all four payloads came out **escaped or inert**, for example `&lt;img src=x onerror=alert(1)&gt;`.
  - **Negative:** the same as the attempt; normal math still renders.
  - **Verification:** no sink found.
- **Phase 5.**
  1. sinks traced
  2. escaping present
  3. **no path**
  4. partly user-supplied
  5. N/A
  6. N/A
  7. KaTeX contract verified
  8. external
  9. executed
  10. N/A
  11. theoretical
  12. defense-in-depth
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, **4 F**, 5 N/A, **6 F** (escaping blocks it).
- **Verdict:** **SEC-11 FALSE POSITIVE** — no injection sink; CSP is backstop hardening.

### SEC-12 — KaTeX 0.17.0 GHSA-238p-pmpm-9mq7: FALSE POSITIVE

- **Step 0.**
  - **Claim:** the installed KaTeX version allows a `trust` bypass, and therefore XSS, if `Object.prototype` is already polluted.
  - **Class:** dependency vulnerability (conditional).
- **Phase 1.**
  - **Data flow:** the same as SEC-11.
  - **Contract:** the advisory requires a prior prototype-pollution primitive.
  - **Cross-references:** the client code was searched for deep-merge or `__proto__` handling of untrusted JSON; none was found.
  - **Environment:** the CSP allows `'unsafe-inline'` (SEC-11), so it would not stop a `javascript:` link. No environmental control helps here.
- **Phase 2.** The attacker controls the math text, but not `Object.prototype`. Bounds: N/A. Race: N/A.
  - **Adversarial:** "API JSON could pollute the prototype" fails, because `JSON.parse` creates an own `__proto__` property and does not touch `Object.prototype`. No merge utility copies untrusted keys.
- **Phase 3 (real impact vs operational robustness).** XSS would be real impact, but only with a second, absent bug.
  - **Primary vs defense-in-depth:** KaTeX's `trust:false` default is the primary control and holds without pollution.
- **Phase 4.**
  - **Pseudocode:** `Object.prototype.trust = true` (needs another bug) → `katex.renderToString("\\href{javascript:…}{x}")` → live `javascript:` link.
  - **Executable** (`unit-poc.test.mjs`): with pollution simulated, it is **unsafe** (the advisory is reproduced). Without it, it is **safe**.
  - **Negative:** the unpolluted render is safe.
  - **Verification:** the precondition is decisive.
- **Phase 5.**
  1. traced
  2. `trust:false` is a real defence, not a gap
  3. **no pollution source**
  4. external text
  5. N/A
  6. N/A
  7. advisory read
  8. external
  9. executed
  10. N/A
  11. conditional
  12. `trust:false` is primary and holds
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, **4 F** (impact only with the simulated precondition), 5 N/A, 6 P.
- **Verdict:** **SEC-12 FALSE POSITIVE** — not exploitable without a second bug. Upgrade anyway.

### SEC-13 — attempt-cap race in `check_practice_answer`: FALSE POSITIVE

- **Step 0.**
  - **Claim:** the cap of 3 attempts can be exceeded by concurrent calls, because `001:655` reads without `FOR UPDATE`.
  - **Class:** race condition.
- **Phase 1.**
  - **Data flow:** user → `check_practice_answer`: it reads the `session_questions` row, checks `attempt_count < 3`, then updates.
  - **Contract:** Postgres READ COMMITTED; the UPDATE waits for and then re-reads the locked row.
  - **Cross-references:** there is a single caller.
  - **Environment:** `strictLimiter` (per user) limits the rate but does not serialise calls, and direct PostgREST calls bypass it.
- **Phase 2.**
  - **Control:** the attacker controls request timing.
  - **Bounds:** each concurrent call that reads the row before the other commits adds one attempt over the cap. 4 > 3 was shown.
  - **Adversarial:** even unlimited attempts reveal nothing new, because attempt 1 already returns the key.
  - **Race feasibility:** proven. Transaction B reads the committed count (2) while transaction A holds the row after its own increment; B passes the check, waits, then increments after A commits.
- **Phase 3 (real impact vs operational robustness).** The extra attempts give nothing: the key is already returned on attempt 1 (SEC-01).
  - **Primary vs defense-in-depth:** the attempt cap is a secondary control against guessing. The primary control, withholding the key, is SEC-01.
- **Phase 4.**
  - **Pseudocode:** A: `BEGIN; check(); sleep; COMMIT` ∥ B: `check()` → `attempt_count = 4`.
  - **Executable** (`db-poc2.test.mjs`, two concurrent connections): the final `attempt_count` was **4**.
  - **Negative:** sequential calls stop at 3 (the fourth raises an error).
  - **Verification:** the race is confirmed.
- **Phase 5.**
  1. traced
  2. cap exists
  3. path real
  4. timing only
  5. 4 > 3 shown
  6. **TOCTOU real**
  7. MVCC semantics
  8. external
  9. executed
  10. **concurrency proven**
  11. no added impact
  12. defense-in-depth
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, 4 P, 5 P, 6 P.
- **Verdict:** **SEC-13 FALSE POSITIVE** — a real race with no security consequence beyond SEC-01.

### SEC-14 — default `GRANT ALL` to `anon`/`authenticated`: FALSE POSITIVE

- **Step 0.**
  - **Claim:** `ALTER DEFAULT PRIVILEGES … GRANT ALL … TO anon, authenticated` (`001:333-334`) opens any future table created without RLS.
  - **Class:** insecure default (latent).
- **Phase 1.**
  - **Data flow:** anon → PostgREST → table.
  - **Contract:** default privileges apply to new tables.
  - **Environment:** forced RLS is enabled on all current tables.
  - **Cross-references:** `list_tables` shows RLS enabled on all 16 tables.
- **Phase 2.** It needs a future migration that forgets RLS; there is no attacker control today.
  - Bounds: N/A. Race: N/A.
  - **Adversarial:** an attacker cannot create tables, because DDL needs the postgres or service role.
- **Phase 3 (real impact vs operational robustness).** Latent; no current impact.
  - **Primary vs defense-in-depth:** forced RLS on each table is the primary control and holds. Narrower default privileges would be defense-in-depth.
- **Phase 4.**
  - **Pseudocode:** `CREATE TABLE public.x(...)` without RLS → anon `SELECT`/`INSERT` succeed.
  - **Executable** (`db-poc2.test.mjs`): a new table without RLS was readable and writable by anon.
  - **Negative:** zero current public tables have RLS disabled.
  - **Verification:** the latent risk is confirmed.
- **Phase 5.**
  1. traced
  2. forced RLS
  3. **no current path**
  4. —
  5. N/A
  6. N/A
  7. Postgres default ACLs
  8. internal (migrations)
  9. executed
  10. N/A
  11. latent
  12. defense-in-depth
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, 4 P, 5 N/A, 6 P.
- **Verdict:** **SEC-14 FALSE POSITIVE** — latent. Add a CI check.

### SEC-15 — `supabaseAdmin` silently falls back to the publishable client: FALSE POSITIVE

- **Step 0.**
  - **Claim:** without `SUPABASE_SECRET_KEY`, the server starts anyway with an anon-level "admin" client (`server.js:40-43`). The IP blacklist and logging then fail open.
  - **Class:** fail-open configuration.
- **Phase 1.**
  - **Data flow:** environment → client construction → all `supabaseAdmin` calls.
  - **Contract:** supabase-js returns `{error}` rather than throwing, so RLS denials stay silent.
  - **Environment:** whether the key is set in Vercel production is unknown.
  - **Cross-references:** the Telegram route guards itself (`server.js:319`); `requirePaidSubscription` returns 403.
- **Phase 2.** Not attacker-controlled: it requires an operator misconfiguration.
  - Bounds: N/A. Race: N/A.
  - **Adversarial:** an attacker cannot unset the variable without Vercel access, which would already be a full compromise.
- **Phase 3 (real impact vs operational robustness).** Under misconfiguration, defense-in-depth controls (blacklist, logs) stop working, and paid routes fail closed.
  - **Primary vs defense-in-depth:** the primary controls (JWT authentication, entitlements, RLS) fail closed. Only defense-in-depth controls fail open.
- **Phase 4.**
  - **Pseudocode:** deploy without the secret → server up → blacklist query denied by RLS → empty set → nothing blocked.
  - **Executable** (`api-poc-misconfig.test.mjs`): with the key unset, the server starts and serves `/api/health` with no start-up guard.
  - **Partly skipped, with justification:** the blacklist fail-open cannot be shown offline, because the fake Supabase does not model RLS by API key. It follows from `lib/ipBlacklist.js:21`.
  - **Negative:** paid routes stay closed (`lib/entitlements.js:13, 24`; covered by existing tests).
  - **Verification:** the missing guard is confirmed.
- **Phase 5.**
  1. traced
  2. some routes guard themselves
  3. **needs misconfiguration**
  4. internal configuration
  5. N/A
  6. N/A
  7. supabase-js error contract
  8. internal
  9. partly executed
  10. N/A
  11. latent
  12. defense-in-depth
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, 4 P, 5 N/A, **6 F**.
- **Verdict:** **SEC-15 FALSE POSITIVE** — latent misconfiguration risk.

### SEC-16 — `/api/health` returns raw database error text: FALSE POSITIVE

- **Step 0.** **Claim:** the unauthenticated health endpoint returns the database client's `error.message` (`server.js:233-253`). **Class:** information disclosure.
- **Phase 1.**
  - **Data flow:** anonymous GET → publishable client → `dbError` in JSON.
  - **Contract:** the supabase-js message for network failures is a generic `TypeError: fetch failed`; PostgREST errors are short codes and messages.
  - **Cross-references:** this is the only route that returns client error text.
  - **Environment:** served publicly on Vercel with no authentication.
- **Phase 2.** The attacker cannot influence the error content. Bounds: N/A. Race: N/A.
  - **Adversarial:** the query is fixed (`mock_tests`, `head: true`, `server.js:238`) and takes no input, so the error text cannot be steered to reveal SQL or data.
- **Phase 3 (real impact vs operational robustness).** The disclosed text tells an attacker the database is unreachable, which is already implied by the 503.
  - **Primary vs defense-in-depth:** no control is at stake. The information is not sensitive.
- **Phase 4.**
  - **Pseudocode:** DB down → `GET /api/health` → `{dbError: "<client message>"}`.
  - **Executable** (`api-poc-misconfig.test.mjs`): returned `503 {"dbError":"TypeError: fetch failed"}`.
  - **Negative:** while healthy, `dbError` is absent (`server.js:249`).
  - **Verification:** the disclosure is confirmed but trivial.
- **Phase 5.**
  1. traced
  2. only while unhealthy
  3. path real
  4. internal
  5. N/A
  6. N/A
  7. supabase-js messages
  8. internal
  9. executed
  10. N/A
  11. **negligible**
  12. N/A: no control at stake
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, 4 P, 5 N/A, 6 P.
- **Verdict:** **SEC-16 FALSE POSITIVE** — negligible information.

### SEC-17 — Gemini key in URL; raw AI output logged: FALSE POSITIVE

- **Step 0.**
  - **Claim:** `/parse-pdf` sends `?key=<GEMINI_API_KEY>` in the URL (`server.js:535`), and raw AI output is logged on parse failure. Either could expose the key or content in logs.
  - **Class:** secret handling.
- **Phase 1.**
  - **Data flow:** server → Google over HTTPS. The URL is encrypted in transit but may be logged by intermediaries or error handlers.
  - **Environment:** `/parse-pdf` is not routed on Vercel (`vercel.json:8-17`); `/api/detect-boxes` uses a header.
  - **Cross-references:** this is the only key-in-URL use.
  - **Contract:** the Gemini API accepts the key either in the `x-goog-api-key` header or in the `key` query parameter.
- **Phase 2.** The attacker would need read access to server, proxy or Google-side logs. Bounds: N/A. Race: N/A.
  - **Adversarial:** the URL is never sent to the browser; the request is server-to-Google. An attacker with log access already has more than this.
- **Phase 3 (real impact vs operational robustness).** No exposure without log access, and the route is dead in production.
  - **Primary vs defense-in-depth:** keeping the key in server environment variables is the primary control and holds. Keeping it out of URLs is defense-in-depth hygiene.
- **Phase 4.**
  - **Pseudocode:** a call to `/parse-pdf` puts the full URL, including `key=`, into any log that records URLs.
  - **Executable** (`api-poc-prod.test.mjs`, fetch intercepted, nothing sent): the captured Gemini URL contains `?key=` (value redacted in output).
  - **Negative:** `/api/detect-boxes` sends no key in its URL.
  - **Verification:** the pattern is confirmed; exposure needs logs.
- **Phase 5.**
  1. traced
  2. header used elsewhere
  3. **needs log access**
  4. internal secret
  5. N/A
  6. N/A
  7. Gemini accepts the `x-goog-api-key` header
  8. internal
  9. executed
  10. N/A
  11. latent
  12. hygiene
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, 4 P, 5 N/A, 6 P.
- **Verdict:** **SEC-17 FALSE POSITIVE** — hygiene issue.

### SEC-18 — practice input validation: FALSE POSITIVE (claim partly refuted)

- **Step 0.**
  - **Claim:**
    - (a) `count`/`p_limit` is unbounded;
    - (b) `/api/check-answer` lacks UUID validation, and `userAnswer:null` gives a 500.
  - **Class:** input validation / robustness.
- **Phase 1.**
  - **Data flow:** request → Express → RPC.
  - **Contract:** `generate_random_practice_session` **rejects `p_limit` > 200** (`003:175-177`), so claim (a) is wrong.
  - `/api/check-answer` maps known RPC messages to 403/404/429 and everything else to a generic 500 (`server.js:1170-1183`).
  - **Environment:** `strictLimiter` applies to `check-answer`; Express caps the retry path at 200 ids.
  - **Cross-references:** `check-answer` is the only route with the null path; the random path of `start-practice` calls the capped RPC.
- **Phase 2.** The attacker controls the inputs.
  - **Race:** N/A.
  - **Adversarial:** "a huge `p_limit` exhausts the database" fails, because it is rejected. "The 500 leaks a stack" fails, because the body is generic.
  - **Bounds:** (a) is bounded at 200 (**math refutes the claim**).
  - **(b):** a null answer → `null.toString()` throws → it is caught.
- **Phase 3 (real impact vs operational robustness).** (b) is operational robustness: a generic 500 with no detail.
  - **Primary vs defense-in-depth:** the SQL bound is the primary control and holds. Express-level validation would be defense-in-depth.
- **Phase 4.**
  - **Pseudocode:** `generate_random_practice_session(…, 1000000)`; `POST /api/check-answer {userAnswer:null}`.
  - **Executable** (`db-poc2`, `api-poc-prod`):
    - (a) is rejected: "Invalid question count requested";
    - (b) returns `500 {"error":"Internal Server Error"}`.
  - **Negative:** `p_limit` 200 is accepted; a missing answer returns a clean 400.
  - **Verification:** (a) refuted; (b) confirmed but harmless.
- **Phase 5.**
  1. traced
  2. **SQL bound exists**
  3. (b) real
  4. external
  5. **≤ 200 proven**
  6. N/A
  7. RPC contract
  8. external
  9. executed
  10. N/A
  11. operational
  12. SQL bound is primary
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, **4 F**, **5 F** (for (a)), 6 P.
- **Verdict:** **SEC-18 FALSE POSITIVE** — (a) refuted; (b) is robustness only. [04](04-SECURITY-FINDINGS.md) has been corrected.

### SEC-19 — Telegram password derived from the service key; replay window: FALSE POSITIVE

- **Step 0.**
  - **Claim:**
    - (a) whoever holds `SUPABASE_SECRET_KEY` can compute any Telegram user's password (`server.js:325`);
    - (b) a signed login payload can be replayed for 24 h (`lib/telegramAuth.js:44-46`).
  - **Class:** authentication design.
- **Phase 1.**
  - **Data flow:** for (a), secret → HMAC → GoTrue password grant. For (b), payload → HMAC check → session.
  - **Contract:** Telegram login payloads carry no nonce; replay protection is the relying party's job.
  - **Environment:** HTTPS protects payloads in transit.
  - **Cross-references:** `verifyTelegramPayload` is the only verifier. The derived password is used only in `/api/auth/telegram`.
- **Phase 2.**
  - **Bounds:** the replay window is 24 h (`lib/telegramAuth.js:44-46`). **Race:** N/A.
  - **Adversarial:** a replay cannot be forged, because the payload is signed with the bot token, which the attacker lacks.
  - (a) needs the service key, which already grants full DB and auth admin rights.
  - (b) needs a captured payload, for example from the victim's device or a log.
- **Phase 3 (real impact vs operational robustness).**
  - (a) adds no capability beyond the service key itself.
  - (b) needs a prior compromise of the payload.
  - Both are design weaknesses: rotation fragility and the replay window.
  - **Primary vs defense-in-depth:** secrecy of the service key and HMAC verification are the primary controls and hold. A nonce and a shorter window would be defense-in-depth.
- **Phase 4.**
  - **Pseudocode:**
    - (a) `pw = HMAC(secret, id); POST /auth/v1/token {email: tg_<id>@t.me, pw}`;
    - (b) send the same payload twice within 24 h.
  - **Executable** (`unit-poc.test.mjs`): (b) the same payload verifies **twice**.
  - **(a) Skipped, with justification:** it needs the real service key, which must never be used (rules of engagement).
  - **Negative:** a payload older than 24 h, and a forged hash, are both rejected.
  - **Verification:** replay is confirmed; preconditions dominate.
- **Phase 5.**
  1. traced
  2. HMAC + freshness
  3. **needs a secret or a capture**
  4. internal / captured
  5. 24 h window
  6. N/A
  7. Telegram widget contract
  8. internal
  9. executed (b)
  10. N/A
  11. requires a stronger compromise
  12. design
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, 4 P, 5 P, 6 P.
- **Verdict:** **SEC-19 FALSE POSITIVE** — design hardening.

### SEC-20 — admin actions not audited: FALSE POSITIVE

- **Step 0.**
  - **Claim:** admin changes to `profiles` (role, suspension, subscription) and `questions` write no `admin_audit_logs` row; only `mock_tests` is audited (`001:251-271`).
  - **Class:** repudiation.
- **Phase 1.**
  - **Data flow:** admin → PostgREST UPDATE → RLS `is_admin()`.
  - **Contract:** the trigger exists on `mock_tests` only.
  - **Cross-references:** `ProfileView.jsx:109-124` and `AdminUsers.jsx` update `profiles` directly; `admin_renew_subscription` writes its own ledger.
  - **Environment:** no Supabase-side audit (for example `pgaudit`) is configured in the migrations.
- **Phase 2.** Only admins can act (trusted role). Bounds: N/A. Race: N/A.
  - **Adversarial:** a non-admin cannot use the gap, because RLS `is_admin()` blocks the update before any audit question arises.
- **Phase 3 (real impact vs operational robustness).** It is a missing detective control for a trusted role, not a privilege gain.
  - **Primary vs defense-in-depth:** RLS is the primary control and holds. Audit logging is a detective, defense-in-depth control.
- **Phase 4.**
  - **Pseudocode:** admin `PATCH /profiles?id=eq.X {role:'admin', subscription_tier:'pro'}` → the audit count is unchanged.
  - **Executable** (`db-poc2.test.mjs`): audit rows before and after the profile change were 1 → 1.
  - **Negative:** an admin `mock_tests` update **is** audited (the count increases).
  - **Verification:** the gap is confirmed.
- **Phase 5.**
  1. traced
  2. trigger exists elsewhere
  3. path real (admins only)
  4. trusted admin
  5. N/A
  6. N/A
  7. trigger semantics
  8. internal / trusted
  9. executed
  10. N/A
  11. repudiation only
  12. detective control
  13. applied
- **Gates:** 1 P, 2 P, **3 F**, 4 P, 5 N/A, 6 P.
- **Verdict:** **SEC-20 FALSE POSITIVE** — governance hardening.

### SEC-21 — CORS reflects any origin outside production: FALSE POSITIVE

- **Step 0.**
  - **Claim:** if `NODE_ENV !== 'production'`, any Origin is allowed (`server.js:100`), so a hostile site could call the API as the victim.
  - **Class:** CORS misconfiguration.
- **Phase 1.**
  - **Data flow:** browser on a hostile origin → API.
  - **Contract:** auth is a Bearer header from localStorage. No cookies are used and `credentials` is not enabled, so a hostile page cannot attach the victim's token.
  - **Environment:** the production mode setting on Vercel is unknown, but likely set.
  - **Cross-references:** this is the only CORS configuration in `server.js` (`:97-100`); `vercel.json` adds no CORS headers.
- **Phase 2.** The attacker controls the Origin, but not the victim's token. Bounds: N/A. Race: N/A.
- **Phase 2 (adversarial).** "A hostile page reads the token" fails, because localStorage is per origin.
- **Phase 3 (real impact vs operational robustness).** Without credentials there is no cross-origin action as the victim. Only public responses could be read.
  - **Primary vs defense-in-depth:** Bearer-token authentication is the primary control and holds. Origin restriction is defense-in-depth.
- **Phase 4.**
  - **Pseudocode:** `fetch(api, {headers: {Origin: evil}})` → the ACAO header is reflected, but there is no token to send.
  - **Executable** (`api-poc-misconfig.test.mjs`): ACAO = `https://evil.example`, and ACAC is **absent**.
  - **Negative** (`api-poc-prod.test.mjs`): in production mode the foreign origin is not reflected.
  - **Verification:** reflection is confirmed but carries no credential.
- **Phase 5.**
  1. traced
  2. no credentials mode
  3. **no credentialed path**
  4. external
  5. N/A
  6. N/A
  7. CORS / fetch credential rules
  8. external
  9. executed
  10. N/A
  11. none
  12. hardening
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, 4 P, 5 N/A, 6 P.
- **Verdict:** **SEC-21 FALSE POSITIVE** — no credential to abuse.

### SEC-22 — production project identity, migration state and CI: FALSE POSITIVE (needs information)

- **Step 0.**
  - **Claim:** the documentation names two different production Supabase projects (`prod-backup/README.md:3` vs `auth-registration.md:3`, `EXECUTION_PROGRESS.md:14` and `src/lib/supabase.js:3`).
  - The readable project has 0 tests and 0 questions; migration 007 is unapplied; there is no CI.
  - **Class:** governance / inventory.
- **Phase 1.**
  - **Trust boundaries:** none crossed. The sources are documentation and metadata, with no data flow from an attacker.
  - **Contract:** `src/lib/supabase.js:3` uses the literal project URL only when `VITE_SUPABASE_URL` is unset at build time.
  - **Environment:** the deployed value of that variable is unknown; reading Vercel environment variables is outside the rules of engagement.
  - **Cross-references:** `prod-backup/README.md:3`, `auth-registration.md:3`, `EXECUTION_PROGRESS.md:14`.
- **Phase 2.** No attacker control. Bounds: N/A. Race: N/A.
  - **Adversarial:** the ambiguity cannot be exploited by itself; it only affects where SEC-01 and SEC-04 apply, which is covered under those findings.
- **Phase 3 (real impact vs operational robustness).** No direct impact. It creates uncertainty about where SEC-01/04 are live, and a risk of misapplied migrations.
  - **Primary vs defense-in-depth:** N/A; no security control is involved.
- **Phase 4.**
  - **Pseudocode:** N/A (no attack); compare the documented project ids with the observed metadata.
  - **Evidence:**
    - `list_tables` on `huypttxfusayjkacsuod`: `mock_tests` 0, `questions` 0;
    - the frontend fallback names `fleiexbcgxrfsfyjrdbn`.
  - **Executable: skipped, with justification.** There is no exploit to run. Settling the question would need the deployed Vercel environment variables, which the rules forbid reading.
  - **Negative:** the migration list of the observed project (003–006) does match the README's record for that project.
  - **Verification:** the inconsistency is confirmed.
- **Phase 5.**
  1. traced across documents
  2. no defensive pattern involved
  3. **no attack path**
  4. internal documentation
  5. N/A
  6. N/A
  7. Vite build-time fallback contract
  8. internal
  9. evidence-based
  10. N/A
  11. none directly
  12. governance
  13. applied
- **Gates:** 1 P, **2 F**, **3 F**, **4 F**, 5 N/A, 6 P.
- **Verdict:** **SEC-22 FALSE POSITIVE** as a vulnerability. It is kept as an open question for the owner.
- **Information supplied (2026-12-18), verdict final:** the owner approved reading the deployment
  configuration. The live bundle's only Supabase origin, the Vercel project and the project's own API
  logs identify `huypttxfusayjkacsuod` as production; `fleiexbcgxrfsfyjrdbn` is a stale fallback that the
  production build does not use. (The "0 tests / 0 questions" above came from the planner's row
  estimates; exact counts on 2026-12-18 were 14 mock tests and 496 questions.) No attacker path exists,
  so the gates are unchanged: **SEC-22 FALSE POSITIVE** — documentation inconsistency, resolved in
  `docs/security-remediation/09-PRODUCTION-MIGRATION-RECORD.md` §1.
- **Gates re-run with the new information:**
  - 1 Process P: every phase was redone above using the deployment evidence.
  - 2 Reachability F: no attacker can influence which project the app uses. The URL is fixed at build time from a Vercel variable that only the owner can edit.
  - 3 Real impact F: the inconsistency caused no exposure. Its only risk, a migration applied to the wrong database, was avoided by confirming production before applying 007/008.
  - 4 PoC validation F: there is no exploit. The evidence is the bundle grep, the Vercel project/domain list and the Supabase API logs (09 §1). The negative is that the fallback project does not occur in the live bundle and is not in the account.
  - 5 Math bounds N/A.
  - 6 Environment P: the env var is set for production and preview, so the fallback is inert.
  - The verdict, now without the "needs information" qualifier: **SEC-22 FALSE POSITIVE**.

## Exploit-chain check

The skill requires checking whether rejected findings combine into a viable attack.

- **SEC-10 + SEC-02 / SEC-03:** per-instance limits amplify the AI cost abuse. This raises the impact of true positives SEC-02 and SEC-03; it does not create a new bug.
- **SEC-13 + SEC-01:** no added capability (the race was confirmed, but the key is already returned on attempt 1).
- **SEC-14 + a future migration:** a latent chain, recorded in the roadmap (CI check for RLS).
- **SEC-11 + any future XSS:** token theft. Latent.
- **SEC-15 + SEC-10:** a missing secret silently disables the blacklist and logging. Configuration risk; recorded.

No combination of rejected findings yields a new exploitable vulnerability today.
