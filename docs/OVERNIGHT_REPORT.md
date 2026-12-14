# Overnight run report

Start 11:04 UTC. Last action about 15:00 UTC (hard stop 15:04 UTC). The clock read by the run jumped, so times are approximate.

## Final state of main
- Last push: e3ef92e (a revert of 5154b3e, D6). Its CI run had NOT finished when the run ended. Last verified green main: e1a9ace (run 49290965332, all jobs, PASS-1/2/3).
- 4c2d7b2 (fix-forward) CI run 49312397356: all jobs green except Backend tests, which failed only at the code-health ratchet (complexFunctions 14 > 13, `build()` in `backend/src/openapi/build.js`, introduced by D6). Integration was green. The revert e3ef92e removes that code and passes the ratchet locally (13). Not yet confirmed in CI: first action next time is to check the CI run of e3ef92e.

## Tasks
| Task | Status | Commit | CI |
| --- | --- | --- | --- |
| 0, 15 | done | 9566186 | 49274275111 green |
| 17, 16 | done / partial (1336 strict errors remain) | 597cd1b, 2984119 | 49277533824 green |
| 19, 18 | done / partial (gitleaks, pip-audit unrun) | 8a25e9d + fix 14311f5 | 49280894451 green |
| 20, 21 | done | e3334cf | 49283439017 green |
| 23, 22 | partial (no flake detector, no time budgets) / done (library only) | d0e275d | 49286100949 green |
| D1, D2 | done / partial (no flood latency gate) | 825f30c | 49288355562 green |
| D3, D4 | done / partial (scanner catches 8 of 34 corpus cases) | e1a9ace | 49290965332 green |
| D5 | pushed (57696ef) | 5154b3e range | integration passed in 49312397356 |
| D6 | BLOCKED, reverted by e3ef92e | 5154b3e | 49294330733 red, 49312397356 red |
| T4 | needs-owner (analysis only, docs/MUTATION_NOTES.md) | this report's commit | n/a |
| E1, E2, E3 | done locally, NOT pushed | see below | none |

## PASS-1/2/3 of the last fully green run (49290965332)
34 files / 599 tests each.

## Measured (script or CI run)
- Frontend coverage 57.49 / 54.29 / 42.35 / 61.34, entry bundle 125.2 kB gzip (task 17).
- Strict typecheck locally at the full local tip: 121 files, 51 clean (42.1%), 1336 errors. In CI at 4c2d7b2: 41 clean, 1366 errors.
- tokenize 1.73x faster (scripts/perf-tokenize.js, local).
- Injection corpus: 8 of 34 cases detected.
- Claims-path mutation: agentRun.repository 8 killed / 1 survived / 20 NoCoverage, aiJob.repository 14 / 2 / 39 (nightly run 49132167197).

## NOT measured
Real-model quality (E1, slot only, docs/REAL_MODEL_RESULTS.md says NOT RUN), any real-DB mutation run, gitleaks and pip-audit results, load on real traffic.

## Blocked
- D6: the openapi `build()` function reached complexity 22 (cap 20) after the header additions; CI red twice (first the typecheck ratchet and a missing error handler in rateLimitShared.test.js, fixed in 4c2d7b2; then the code-health ratchet). Reverted. To resume: split `build()` into smaller functions, re-apply 5154b3e (git revert e3ef92e), run `node ops/health/code-health.js` and `node scripts/typecheck-ratchet.js` first.

## Needs owner
Real-model keys; regenerating backend/package-lock.json (125 entries without hash); first release tag; backup schedule and RPO/RTO; external /ready probe; real Sentry project; AuditLog and Notification retention; real traffic for org quota defaults; first gitleaks/pip-audit results; real-DB mutation run and the nightly floor for aiJob.repository.

## Local commits NOT pushed (in order, still on the author's machine)
E3 (docs/EVIDENCE.md), E2 (ADRs 0016-0025), E1 (real-model slot), connector fixture CRLF fix, JSDoc on twelve modules (baseline 1336), CI compose seed check. Push them in pairs after confirming CI of e3ef92e is green. Note: the E3 evidence test and README count rows were computed with D6 present, so re-check them after the revert.

## Resume at
1. Check CI for e3ef92e. If red, fix that first.
2. Push the unpushed commits in pairs (E3+E2, then E1+fixture fix, then JSDoc+compose).
3. Re-do D6 after splitting `build()`.
