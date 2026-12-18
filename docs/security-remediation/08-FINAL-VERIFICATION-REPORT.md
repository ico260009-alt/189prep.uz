# 08 — Final verification report

Independent post-fix verification of base `5f45f45` (end of audit) against `2be20f0` (last
code commit). Every skill named here was actually invoked in this session; what each one
contributed is stated.

## 1. Post-patch validation (`post-patch-validation` skill, runtime evidence)

The skill's runner checked out both revisions in isolated worktrees, ran 19 checks on each
side (side-blind for exploits and variants), and required a `PPV_REACHED` marker before
each safety assertion, so a broken harness could not count as a reproduction. Evidence:
`evidence/post-patch-validation/` (plan, helper scripts, `result.json`, `report.md`).

**Final run: status `complete`, 0 findings, 0 gaps.** Human review is still required (the
runner always requires it).

| Check | Kind | Base `5f45f45` | Patched |
|---|---|---|---|
| e01 SEC-01 live exam keys (DB) | exploit | 3 of 7 fail | 7/7 |
| e02 SEC-02 admin-only AI routes | exploit | 13 of 18 fail | 18/18 |
| e03 SEC-03 free essay quota (API) | exploit | 4 of 8 fail | 8/8 |
| e04 SEC-04 Telegram canonical id / race | exploit | 6 of 8 fail | 8/8 |
| e05 SEC-07 suspended account | exploit | 5 of 6 fail | 6/6 |
| e06 SEC-13 attempt-cap race | exploit | 1 of 2 fail | 2/2 |
| e07 SEC-18 check-answer validation | exploit | 13 of 18 fail | 18/18 |
| v01 SEC-01b scheduled mocks (DB) | variant | 4 of 7 fail | 7/7 |
| v02 SEC-01 submit-exam redaction (API) | variant | 2 of 3 fail | 3/3 |
| v03 SEC-03 claim functions (DB, concurrent) | variant | 5 of 5 fail | 5/5 |
| v04 SEC-04 quarantine/constraint (DB) | variant | 2 of 2 fail | 2/2 |
| v05 SEC-07 suspension in DB | variant | 3 of 3 fail | 3/3 |
| v06 SEC-18 start-practice validation | variant | 8 of 11 fail | 11/11 |
| v07 SEC-18 practice RPC input | variant | 2 of 2 fail | 2/2 |
| c01 grading + Telegram unit tests | control | pass | pass |
| b01 grading output + Telegram hash | behavior | — | byte-identical to base |
| r01 each revision's own API suite (46) | regression | pass | pass |
| s01 auth + RLS security suites (82) | security | pass | pass |
| t01 full suite | suite | — | 401/401 |

The passing tests on the base side are the legitimate cases of each group. Two earlier runs
are kept as history: run 1 had no usable DB evidence because the runner's TMPDIR was not
readable by the throwaway Postgres user; run 2 had a suite-glob error in the plan. Both were
harness problems; neither changed a verdict.

## 2. fp-check (High finding re-verified after the fix)

Full write-up (all phases, the 13 checklist items, six gates):
`evidence/fp-check-sec01/FP-CHECK-SEC01-POSTFIX.md`. Executable PoC:
`evidence/fp-check-sec01/poc_sec01_postfix.mjs`.

| PoC run | Negative PoC (unsealed test) | Sealed paths returning a key |
|---|---|---|
| audited schema (001–007) | key obtained | 7 |
| fixed schema (001–008) | key obtained | 0 |

Scope: SEC-01/01b (the only High finding). The other findings keep their audit fp-check
verdicts (`docs/security-audit/15-FP-CHECK-VERIFICATION.md`); their fixes are verified by
section 1.

Claim: "a student with an exam in progress, or a scheduled mock not open / live and not
completed, can still obtain that test's answer key through any path."
**Verdict: FALSE POSITIVE at HEAD (SEC-01 is no longer exploitable).** Gate 2
(reachability) fails on every path:

- practice RPCs: `answer_key_locked_for` in both admission paths, random practice and
  `check_practice_answer` (checked before grading or counting);
- `/api/submit-exam` for custom tests: keys withheld, fail closed;
- `/api/check-answer`: goes through the RPC; DB text not reflected;
- PostgREST under RLS: `questions` is admin-only (bookmark policy inert); `attempts` and
  `session_questions` are own-rows only and contain no keys (an `is_correct` flag is only
  written after a check, which is now sealed);
- AI routes do not read questions; storage holds papers/figures, not keys.

Gate 5 (bounds): the seal holds while `expires_at + 60 s > now()` and the submission is
accepted only while the same condition holds (both evaluated by the database), so "read the
key, then still submit" needs the condition false and then true again: impossible.
Residual outside the claim: retake after self-review (07).

## 3. Variant analysis (`variant-analysis` skill)

Five root causes, searched across `server.js`, `api/`, `lib/`, `src/`, all migrations (on a
built database: policies, function bodies, privileges) and storage:

| Root cause | Search | Result |
|---|---|---|
| Key columns reachable | functions whose body reads key columns and are callable by `authenticated`; policies on key-bearing tables; server/client reads of `questions` | Only `check_practice_answer` (sealed). Client reads go through RLS (admin-only). New variant: retake after self-review (product decision) |
| Missing role/suspension check | every route's middleware chain | All covered (table in 03) |
| Per-session instead of per-user quota | free AI paths | `grade-answer` uncapped beyond rate limit (cost, documented) |
| DB error text / 500 on bad input | every JSON response in `server.js` | Only fixed strings remain; Gemini error text stays in admin-route logs |
| Read-modify-write without lock | definer functions with SELECT INTO + write | `create_exam_session` (informational, no gain); others lock or upsert |

Public storage buckets were identified as an adjacent (paper, not key) exposure (07).

## 4. Differential review (`differential-review` skill)

19 files, +2587/−98 at the time of review. Every removed security-relevant line was
inspected:

- Validation and access checks were replaced by stricter ones; none was removed without
  a replacement.
- The per-session essay claim was replaced by the database claim; `essay_graded_at` has no
  other reader.
- `userAnswer.toString()` (any type) became string/integer only. The practice UI sends a
  number (MCQ), a string (written) or a JSON string (`multipart_ab`), all still accepted.
- `check_practice_answer` grading is equivalent to 001 (trimmed answers; integer overflow
  now impossible).
- Telegram password derivation is unchanged (behaviour check b01).
- Only `handle_new_user` writes `telegram_id`, so the quarantine affects squats only; no
  flow changes a Telegram user's e-mail, so the new CHECK cannot break an update.

**Finding:** the notification guard was a deny-list; a future column would have been
writable by the recipient. Fixed (`2be20f0`) with a test that fails on the previous guard.
No other regressions found. Adversarial modelling was done inline (no agent spawned);
scenarios are in sections 2 and 3.

## 5. Scans

See 06. No new vulnerability; one Semgrep match removed; production dependencies have 0
known advisories.

## 6. Conclusion

Every confirmed vulnerability (SEC-01, 01b, 02, 03, 04, 07) and the two additional
weaknesses (SEC-13, 18) are fixed in the repository and verified by executable tests that
fail before and pass after. The database fixes take effect only once migration 008 is
applied to the correct production project.

**Update 2026-12-18:** the production project was identified (`huypttxfusayjkacsuod`), backed up, and
migrations 007 + 008 were applied and verified there (09-PRODUCTION-MIGRATION-RECORD.md). The remediated
server is not deployed yet (07, B3).

**Production readiness: database migrated and verified; server deployment pending — production not yet secured.**
