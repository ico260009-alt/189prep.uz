# fp-check: SEC-01 re-verified after the fix

Skill: `fp-check` (invoked in the remediation session). Scope: SEC-01/01b, the only High
finding. The rules of engagement require fp-check for High/Critical. The Medium/Low findings
keep their audit verdicts (`docs/security-audit/15-FP-CHECK-VERIFICATION.md`); their fixes are
verified by the post-patch validation run (`../post-patch-validation/`) and the regression
tests. They were not re-run through fp-check.

Code under review: base `5f45f45` (audited) and the fix at `2be20f0`
(`supabase/migrations/008_exam_integrity_remediation.sql`, `server.js`).

## Step 0: claim

- **Claim to verify (post-fix):** an authenticated student can still obtain a test's answer
  key (`correct_option_index`, `correct_answer_text`, `explanation_uz/ru`) while the key is
  sealed for them, through any path.
- **Sealed means:**
  - (S1/S2) they have that test's exam in progress;
  - (S3) the test is scheduled and has not opened;
  - (S4) the test is scheduled, live, and they have not completed it.
- **Alleged root cause (if still true):** a key-returning path that skips the seal.
- **Trigger:** practice RPCs, `/api/check-answer`, `/api/submit-exam` for a custom test, or
  direct PostgREST reads.
- **Impact if true:** information disclosure (exam answers), High at audit time.
- **Threat model:** the attacker is a logged-in, non-admin student with the publishable key
  and their own JWT. They can call any PostgREST table/RPC granted to `authenticated` and
  any API route. They cannot use the service key.
- **Bug class:** logic / authorization (information disclosure).
- **Route:** deep. Cross-component (Express → PostgREST → SECURITY DEFINER → RLS), and time
  (window and deadline) is part of the condition.

## Phase 1: data flow

Sources are attacker-chosen ids (question ids, subject strings, session ids) and timing.
The sink is any response containing key columns.

| Path | Trust boundary | Validation before the sink (HEAD) | API contract |
|---|---|---|---|
| `create_practice_session(ids)` → `check_practice_answer` | client → PostgREST → SECURITY DEFINER (runs as owner, bypasses RLS) | admission excludes `answer_key_locked_for(uid, test)`; at check time the same predicate is evaluated again, before grading, counting or building the reply (`008` §2) | returns the key in the reply JSON for any check that gets past the guards |
| practice session created **before** sealing → check | same | re-evaluated on every call (not cached at admission) | same |
| `generate_random_practice_session(subject)` | same | `AND NOT answer_key_locked_for(v_uid, mt.id)` | returns a session id only |
| `get_practice_questions(session)` | same | own session only; selected columns exclude keys | id, text, options, metadata |
| `get_question_metadata(tests)` | same | `NOT test_schedule_sealed_for` | topic/difficulty only |
| `/api/check-answer` | browser → Express → user-JWT RPC | UUID and answer validation, then the RPC above; DB errors mapped to fixed text | forwards the RPC result |
| `/api/submit-exam`, practice session | browser → Express (service client) | `withholdSealedKeys`, via `answer_key_locked_tests` (service only); on error **all** keys are withheld | graded questions |
| `/api/submit-exam`, exam session | same | only the user's own exam, once, before deadline + grace | full review (by design) |
| PostgREST `questions` | client → RLS | `Admins manage questions`; `Users view bookmarked questions` is inert (`b.question_id = b.id`) | no rows for students |
| PostgREST `attempts`, `session_questions` | client → RLS | own rows only; contain no key columns | — |
| Storage | client → storage RLS | public buckets hold papers and figures, not keys | — |

**Environment protections:**

- RLS is forced on every table.
- EXECUTE on the service-only predicates is revoked from authenticated and anon (008 §8).
- The submit grace and the seal grace are both 60 s, evaluated with the database's `now()`.

**Cross-references:** the variant analysis (doc 08 §3) found no other function callable by
`authenticated` whose body reads key columns.

## Phase 2: exploitability

- **Attacker control:** full control of ids, subject and timing; no control over the
  `test_sessions` status of others, over `mock_tests` scheduling, or over `profiles.role`
  (written only by admins / the service role).
- **Bounds / maths:** see Gate 5. The seal window and the submission window are
  complementary at every database instant.
- **Race conditions:**
  - *Check vs. exam start:* the predicate reads `test_sessions` in the same statement as the
    grading. An exam started after a check began can only matter for that one check, which
    already passed the guard before the exam existed; that is not a sealed state.
  - *Concurrent checks:* the `FOR UPDATE` on `session_questions` serialises checks, so
    attempt counting cannot be raced.
  - *Seal ending:* the seal ends only through completion (submit) or deadline + grace. The
    former is the user's own completion; the latter closes the submission too.
- **Adversarial analysis:** the attacker tried every route above in the executable PoC (Phase
  4), including the strongest one from the audit (a practice session created before the
  exam, then checked during it). Further ideas, each traced in code:
  - *Admin role:* not self-assignable.
  - *Bookmarks policy:* inert.
  - *Calling the predicates directly:* permission denied.
  - *Abandoning the exam to lift the seal:* for an unscheduled mock this is not a sealed
    state, since its questions are normal practice content outside an exam (product design).
    For a scheduled live mock the seal requires *completion*, not merely no running exam.
  - *Submit blank, review, retake:* not a disclosure while sealed. The review comes after
    completion. Recorded as a product residual.

## Phase 3: impact

- **Real impact if the claim held:** disclosure of exam answers (integrity of the platform's
  core product). That is real security impact, not robustness.
- **Primary vs. defence in depth:**
  - *Primary control:* the database seal, enforced inside the SECURITY DEFINER functions that
    are the only key-returning paths callable by students.
  - *Defence in depth:* RLS keeps `questions` admin-only, and `withholdSealedKeys` in Express
    fails closed.
  - The PoC shows the primary control holds by itself, with every key-returning RPC probed
    directly at the SQL layer.

## Phase 4: PoC

**Pseudocode (the audit attack, replayed against the fix):**

```
Data flow: attacker ids → create_practice_session / generate_random_practice_session
           → check_practice_answer (wrong answer ×3) → reply JSON {correctOptionIndex, explanation}
Attacker controls: question id or subject of the sealed test, the timing (practice made before the exam)
Trigger:
  sid = create_practice_session([q_of_T])      -- before or during the exam
  create_exam_session(T)                       -- exam in progress
  repeat 3: check_practice_answer(sid, q, '0') -- 001 reveals the key at the latest on the 3rd
Expected at HEAD: 'Question is locked until its exam is over'; no session admitted for new practice
```

**Executable PoC:** `poc_sec01_postfix.mjs` (local throwaway Postgres; `base` = 001–007,
`head` = 001–008). It probes:

- 7 key-returning RPC paths (S1–S4);
- 5 direct-read paths per sealed situation (questions, bookmark join, own attempts,
  `get_practice_questions`, `get_question_metadata`);
- the service-only predicate.

| Run | Negative PoC (unsealed test) | Sealed paths that returned a key |
|---|---|---|
| `base` (`poc_output_base.txt`) | key obtained (probes work) | **7** (S1, S2 ×2, S3 ×2, S4 ×2), exit 1 |
| `head` (`poc_output_head.txt`) | key obtained (probes work) | **0**, exit 0 |

**Negative PoC:** the same probes, on a test with no exam and no schedule, obtain the key on
both schemas. So "0 leaks" at HEAD is a real absence, not a blind probe, and legitimate
practice still reveals keys as designed.

**Express-layer PoCs (unit tests):**

- `tests/api/remediation.test.js` "SEC-01: submitted custom tests…": the sealed key is
  withheld, and on error everything is withheld.
- The "SEC-18 … locked" mapping.

Both fail on base and pass on HEAD (post-patch validation checks v02 and e07).

**PoC verification:**

- The base run reproduces the audited vulnerability on exactly the paths the audit reported.
  This confirms the PoC exercises the real attack.
- The head run shows each one refused, with the expected error text for S1 and "no session
  admitted" for S2–S4.

## Phase 5: devil's advocate (13 checklist items)

1. **Full validation chain traced?** Yes. For each path, from the RPC entry through
   admission, the per-call seal check and the reply construction (Phase 1 table).
2. **Conditional logic mapped?** The seal is
   `in_progress exam (deadline+60 s) OR schedule-sealed`. Schedule-sealed is
   `now < available_from OR (available_until set AND now ≤ available_until AND not completed)`.
   Admins are excluded. Every key-returning branch sits after this check.
3. **Defensive patterns distinguished?** The Express redaction is defence in depth. The
   verdict does not rely on it (the SQL PoC alone shows 0 leaks).
4. **Exploitable paths confirmed by tracing, not assumed?** Each path was executed in the PoC.
5. **Data source trust?** Ids and timing are attacker-controlled. Session state and schedule
   are server-controlled. Role is admin-controlled.
6. **Bounds logic?** Gate 5 proof below.
7. **TOCTOU?** Phase 2 race analysis. The check and the use are in one statement and one
   transaction, and the row lock covers the counted row.
8. **API contracts and trust boundaries?**
   - SECURITY DEFINER bypasses RLS, so the guard inside the function is what matters. It is
     present in every such function that touches keys.
   - The service-only predicates are not callable by students (PoC).
9. **Internal vs external data?** `mock_tests.available_*` and `test_sessions.status` are
   written by admins and by server-side functions, not by the attacker.
10. **Concurrency actually possible?** Yes. Two connections are possible, and handled by the
    row lock (SEC-13 test with real concurrency).
11. **Real vs theoretical impact?** Real if it held (answer disclosure). It does not hold.
12. **Defence in depth vs primary?** Primary control verified on its own (item 3).
13. **Applied rigorously?** Items 1–12 answered with code references and executed evidence.
    Re-read of the 008 source after concluding:
    - the `answer_key_locked_for` call in `check_practice_answer` precedes the grading and
      the `jsonb_build_object` reply;
    - both admission queries carry `AND NOT answer_key_locked_for`.

**The 7 standard questions:**

- Pattern bias: the verdict comes from executed probes, not patterns.
- Trust confusion: none (item 5).
- Proof rigour: Gate 5.
- Defence-in-depth confusion: item 3.
- Hallucination check: base reproduces and HEAD refuses, on the same harness.
- Dismissing a real bug: the residuals are listed rather than dismissed (retake after
  self-review, papers in public storage).
- Invented mitigations: every mitigation cited was re-read in `008` and `server.js`.

## Gate review

| Gate | Result | Evidence |
|---|---|---|
| 1. Process | PASS | Phases 0–5 documented above, with executed evidence |
| 2. Reachability | **FAIL** (for the claim) | No sealed key-returning path is reachable at HEAD: 0 of 7 RPC paths, all direct reads empty, predicate not callable |
| 3. Real impact | PASS (the impact would be real) | Answer disclosure is information disclosure |
| 4. PoC validation | **FAIL** (for the claim) | The PoC reproduces on base (7 leaks) and fails to obtain a key on HEAD (0). The negative PoC shows the probes work |
| 5. Math bounds | **FAIL** (for the claim) | Let `D = expires_at + 60 s` and `t` be the database time. Reading the key needs `t₁ ≥ D` (seal ended, exam not completed). Submitting needs `t₂ < D`. With `t₂ > t₁` this gives `D ≤ t₁ < t₂ < D`, a contradiction. For a scheduled live mock, unsealing needs a *completed* session, after which submission is impossible (completed sessions cannot be re-submitted) |
| 6. Environment | PASS (no environment protection needed) | The verdict does not depend on an environment protection; forced RLS and revoked EXECUTE add depth |

## Verdict

**BUG #1 (SEC-01/01b, post-fix) FALSE POSITIVE.** At `2be20f0` the answer key of a sealed
test is not obtainable by a student.

- Gate 2 fails: no reachable sealed key-returning path.
- Gate 4 fails: the PoC reproduces on base and not on HEAD.
- Gate 5 fails: the seal and submission windows are disjoint.

The vulnerability is fixed, once migration 008 is applied.

**Summary:** 0 TRUE POSITIVES, 1 FALSE POSITIVE. SEC-01 is no longer exploitable in the
repository.

**Residuals outside the claim (doc 07):**

- retake after self-review of a live scheduled mock (a product decision);
- the paper (not the key) is readable in a public bucket.
