# Overnight report

First window: 11:04 to about 15:04 UTC (14 Dec 2026). Second window (the continuation brief): about 17:42 to about 20:30 UTC. Times are read from the runner and approximate.

## Final state of main
- Last commit with CI verified green: 13f6340, CI run 49377888880 (all 8 jobs). PASS-1/2/3: 35 files / 603 tests each.
- No red commit is left on main. Red runs during the work, all resolved: 5154b3e (D5 and D6 together: typecheck ratchet, missing error funnel in a test, then complexity ratchet and a speed gate set before it had run in CI), reverted and re-applied correctly; 99d0501 (D5 gate failed at 1.11x on the runner), reverted by fe93fcd; one E2E install-step hang on e4f7215 (cancelled in `playwright install`, passed on re-run of that job).

## Tasks
| Task | Status | Commit | CI |
| --- | --- | --- | --- |
| 0, 15 | done | 9566186 | 49274275111 |
| 17, 16 | done / partial (strict errors remain) | 597cd1b, 2984119 | 49277533824 |
| 19, 18 | done / partial (gitleaks, pip-audit unrun) | 8a25e9d + 14311f5 | 49280894451 |
| 20, 21 | done | e3334cf | 49283439017 |
| 23, 22 | partial (no flake detector, no time budgets) / done (library only) | d0e275d | 49286100949 |
| D1, D2 | done / partial (no flood latency gate) | 825f30c | 49288355562 |
| D3, D4 | done / partial (see D4 below) | e1a9ace | 49290965332 |
| R5b lockfile | done: 125 entries filled, 0 remain | 99d0501 | 49343176361 |
| E3, E2 | done | ce6a667 | 49352332834 |
| E1 (slot only) | done, numbers needs-owner | 2306947 | 49356059240 |
| JSDoc + compose seed check | done | 17341a0 | 49359006669 |
| D6 | done (refactor then re-apply) | 0e4af37, e4f7215 | 49362178227 |
| D5 | done, gate calibrated | adb0191, 7c032c0 | 49365774872, 49375098651 |
| T4 | done: floors raised | 7c35f6b, 13f6340 | 49368699525, mutation 49372121119 |
| Frontend component tests, types, injection rules | done | 3cd4156, 73a3087 | 49368699525, 49372101386 |
| Held-out injection set, benign corpus | done | 685ce91 | 49375098651 |

## Measured (script or CI run; CI-runner numbers are SIMULATED, not production)
- Integration PASS-1/2/3: 35 files / 603 tests each (34 / 599 before the repository transitions test).
- Strict typecheck (`tsc --checkJs --strict`): 57 of 121 files clean (47.1%), 1296 errors (51 clean / 1336 at the start of this window).
- Frontend coverage, local: 59.92 / 59.59 / 44.77 / 63.68 (statements / branches / functions / lines); floors 58 / 58 / 43 / 62. Before: 57.71 / 54.74 / 42.45 / 61.51.
- Tokenize speedup in CI: 1.21, 1.19, 1.22, 1.21, 1.21x (run 49365774872); gate 1.05x (lowest CI ratio seen 1.11x minus 0.06). Locally on Windows 1.6x to 1.9x.
- Claims-path mutation score (real MongoDB in CI, run 49372121119): agentRun.repository 96.55, aiJob.repository 95.71 (were 27.59 and 20.00); floors 93 and 92.
- Injection scanner: tuning corpus 27 of 34 (was 8). **Held-out set (20 fresh cases, not tuned on): 3 of 20 (15%).** Benign corpus: 0 false positives of 30. The 27 of 34 overstates the scanner: it was measured on the cases the rules were written against (OBS-A10). Blind result (independent audit, 30 attacks written without reading the rules): **5 of 30** detected, 3 of 30 benign falsely flagged (docs/audit/round-1/D-injection.txt, docs/PROMPT_INJECTION_MEASUREMENT.md); not re-measured after the later fixes.
- Backend lockfile entries without integrity or URL: 0 of 543 (was 125).
- OpenAPI `build()` split: every function at complexity 13 or less; generated document byte-identical.

## NOT measured
Real-model quality (E1 is a slot that runs nothing without a key); the unit-group Stryker run since its two initial-test fixes; the effect of the queued-row `markFailed` test on the aiJob mutation score; scanner behaviour against real attackers or other languages; `npm audit signatures` (network failed); gitleaks and pip-audit (security.yml never run).

## Blocked
None at the end. (D5 and D6 were blocked and reverted once each, then redone.)

## Needs owner
Real-model keys (E1 numbers); first release tag (release.yml never run); backup schedule and RPO/RTO; external /ready probe; real Sentry project; AuditLog and Notification retention limits; real traffic for the org quota defaults; first gitleaks and pip-audit results; unit-group mutation floors after a green full Stryker run; whether to keep the D5 speed gate at 1.05x.

## Resume at (first todo)
1. Re-run the full Stryker job (`mutation`, Actions, workflow_dispatch) and set its unit floors from it.
2. OBS-A8 (other languages) and OBS-A9 (obfuscation) in the scanner, and a fresh held-out set for any future rule work.
3. D2 quiet-tenant flood latency gate; task 23 flake detector and per-suite time budgets; the remaining 64 files with strict type errors (1296).
