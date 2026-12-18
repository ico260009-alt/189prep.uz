# Post-Patch Validation

All supplied checks passed. Human review is still required.

Declared evidence level: runtime (execution of the reported behavior and its safety assertions).

Assessment: complete. Human review is required.

## Findings

No supported failures in the supplied checks.

## Validation gaps

All required checks produced usable evidence.

## Evidence

Finding: SEC-REMEDIATION: Answer-key disclosure (SEC-01/01b), missing admin/suspension checks (SEC-02/07), per-session free AI quota (SEC-03), Telegram id squatting (SEC-04), attempt-cap race (SEC-13), missing input validation (SEC-18)

Base commit: `5f45f453368004dec43b44bcd85b0bce754e2261`

Patch SHA-256: `850a85e92a52fbe2bb130173966153fc51b8cef31b23305e9933005b32c799cf`

Submodules: none

Forwarded environment: none

The table records whether each run matched its expected result. For exploits and
variants, a matched baseline means the safety assertion failed as expected.
Observations require the controls and comparisons described in the findings and gaps.

| Check | Kind | Base expectation | Patched expectation | Output comparison |
|---|---|---|---|---|
| `b01-behavior-scoring-telegram-hash` | behavior | matched | matched | same |
| `c01-control-scoring-unit` | control | matched | matched | not compared |
| `e01-sec01-live-exam-keys-db` | exploit | matched | matched | not compared |
| `e02-sec02-admin-only-ai` | exploit | matched | matched | not compared |
| `e03-sec03-free-essay-api` | exploit | matched | matched | not compared |
| `e04-sec04-telegram-api` | exploit | matched | matched | not compared |
| `e05-sec07-suspended-api` | exploit | matched | matched | not compared |
| `e06-sec13-attempt-race-db` | exploit | matched | matched | not compared |
| `e07-sec18-check-answer-api` | exploit | matched | matched | not compared |
| `r01-regression-own-api-suite` | regression | matched | matched | not compared |
| `s01-security-own-auth-and-rls` | security | matched | matched | not compared |
| `t01-suite-npm-test` | suite | not run | matched | not compared |
| `v01-sec01b-scheduled-mock-db` | variant | matched | matched | not compared |
| `v02-sec01-submit-redaction-api` | variant | matched | matched | not compared |
| `v03-sec03-free-essay-db` | variant | matched | matched | not compared |
| `v04-sec04-telegram-db` | variant | matched | matched | not compared |
| `v05-sec07-suspension-db` | variant | matched | matched | not compared |
| `v06-sec18-start-practice-api` | variant | matched | matched | not compared |
| `v07-sec18-practice-rpc-db` | variant | matched | matched | not compared |

## Next steps

Review the saved assertions and omitted paths before accepting the patch. A complete
assessment means the supplied checks produced usable evidence.
It does not establish that coverage is exhaustive.
