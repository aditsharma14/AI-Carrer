# After (DRAFT, filled in as phases finish; the final column is re-measured at Phase 10)

Every figure cites a saved output. A row marked **to re-measure** has no fresh number yet and is not claimed. Baseline: `docs/quality/before.md` (commit 07c97c8, 2026-12-19).

| Gate | Before | After | Output |
|---|---|---|---|
| Backend strict types | 121 files in program, 57 clean, 1296 errors | 297 of 297 files clean, 0 errors | `docs/TYPECHECK.md`, `docs/EVIDENCE.md` (E-6) |
| Frontend strict types | not checked (no types) | 212 of 212 files clean, 0 errors (JSDoc under `checkJs` strict; no `.ts` files) | `docs/evidence/frontend-typecheck-5a-2026-12-20.txt` |
| Backend unit coverage | statements 74.62, branches 74.48, functions 62.85, lines 75.3 | 78.16 / 75.94 / 67.22 / 78.99 (re-measured after audit round 2; was 76.95 / 75.4 / 66.25 / 77.55 after round 1; gate 75 / 74 / 63 / 76, unchanged) | `docs/evidence/round-2-fixes/backend-unit-coverage.txt` |
| Backend coverage, unit and integration together | not measured | 92.67 / 87.16 / 91.07 / 94.03 (gate 92 / 86 / 90 / 93, in CI) | `docs/measurements/backend-coverage-merged-2026-12-21.json` |
| Frontend coverage | 59.92 / 59.59 / 44.77 / 63.68 | 94.23 / 88.7 / 91.93 / 95.16 (gate 93 / 87 / 91 / 94, unchanged) | `docs/evidence/round-1-fixes/frontend-coverage.txt` |
| Frontend tests | 26 files, 217 passed, 12 skipped | 54 files, 490 passed, 12 skipped (the 12 skipped were already there; none added; after audit round 2) | `docs/evidence/round-2-fixes/verify.txt` |
| Frontend bundle (gzip) | entry 125.2 kB, largest other 105.2, total 373.3 | entry 106.4, largest other 105.2, total 393.2 (budgets 110 / 112 / 400; re-measured after audit round 2, `docs/evidence/round-2-fixes/frontend-final.txt`) | `frontend/scripts/check-bundle.mjs` output |
| axe in a real browser | none | zero violations on 19 pages, light and dark, no allow-list | `docs/evidence/browser-checks-2026-12-20.txt` (104 passed) |
| Lighthouse (mobile, median of 3) | none | landing performance 98, accessibility 100, best practices 96, SEO 100, LCP 960 ms, CLS 0 | `docs/measurements/lighthouse-2026-12-20.json` |
| Visual regression | none | 24 baselines made in the CI Linux image | `e2e/browser/__screenshots__/` |
| API fuzz (Schemathesis) | none | 67 of 67 operations, 3,300 cases at 100 examples per operation, 0 failures after one fix (a 500 on `targetRole`) | `docs/evidence/schemathesis-2026-12-21.txt` |
| Mutation gate | global break 78 | global break 90; every unit file between 96.30 and 100 in the last full run | `docs/evidence/mutation/run-50532484281-scores.txt` |
| Drills with postmortems | 1 (game day) | 5; the worker-kill drill found jobs lost after a crash, fixed | `docs/DRILLS.md` |
| CI jobs with a timeout | 9 of 24 (counted from the workflow files before the change) | every job (a test holds it) | `backend/test/workflowTimeouts.test.js` |
| Docs | no index | index of every document, link check as a test | `docs/README.md`, `backend/test/docsLinks.test.js` |
| Backend tests | 141 files, 1419 passed | unit: 174 files, 1740 passed (after audit round 2, `docs/evidence/round-2-fixes/backend-unit-coverage.txt`); integration (real MongoDB, Redis, Mailpit, the Python service): after audit round 2, locally, each of the 3 passes 46 files (45 passed, 1 skipped), 445 passed, 3 skipped, plus the Redis outage test 6 passed (`docs/evidence/round-2-fixes/integration-pass1-flags-off.txt`, `integration-pass2-service-up.txt`, `integration-pass3-service-down.txt`, `integration-redis-down.txt`); before: 41 files, 408 passed, 3 skipped (local, 2026-12-22); CI, each of its 3 passes: 41 files, 641 passed ([run 51089029546](https://github.com/aditsharma14/AI-Carrer/actions/runs/51089029546), job "Integration tests (real MongoDB and Redis)", commit 987ba35). Why 408 and 641: the 3 skipped are POSIX-only (`lifecycle.test.js`); `concurrency.test.js` repeats its 5 scenarios 5 times locally (25 tests) and 50 times in CI (`CONCURRENCY_REPEAT`, 250 tests); 411 - 25 + 250 = 636, and 5 repository tests were added after the local run. After the review fixes, the same job on the next commit ([run 51121500501](https://github.com/aditsharma14/AI-Carrer/actions/runs/51121500501)) shows 650 passed in each of its 3 passes; after audit round 2 ([run 51291510635](https://github.com/aditsharma14/AI-Carrer/actions/runs/51291510635)), 46 files and 673 passed in each of its 3 passes | `docs/evidence/round-1-fixes/backend-unit-coverage.txt`, `docs/evidence/round-1-fixes/integration.txt` |
| ai_service tests | 555 passed, 1 skipped | 607 passed, 1 skipped, 1 deselected (after audit round 2) | `docs/evidence/round-2-fixes/ai-service-pytest.txt` |
| Files over 300 lines | 8 files, largest 518 | none in backend/src or ai_service/src (the gate holds) | `docs/evidence/round-1-fixes/file-size.txt` |
| npm audit, pip-audit, gitleaks | see before.md | **to re-measure** | |
| Injection scanner on held-out sets | see docs/EVIDENCE.md E-12 (same author caveat) | **blind result 5 of 30 detected, 3 of 30 benign flagged** (independent auditor); not re-measured after the later fixes | `docs/audit/round-1/D-injection.txt`, `docs/PROMPT_INJECTION_MEASUREMENT.md` |

## What was not done, or is weaker than it sounds
- Frontend and backend coverage gates sit just under the measured numbers; they show the tests run the code, not that the code is right.
- The injection numbers are by the same author as the rules (docs/EVIDENCE.md E-12); a blind set is owed to the fresh audit.
- No real traffic exists, so every SLO and capacity figure is a proposal or a simulation.
- Mutation testing runs nightly on Linux, not on every push, and not on Windows (the runner crashes there).
- The local Vitest start-up flake (docs/TECHNICAL_DEBT.md, FLAKE-2) has no proven cause; CI never showed it.
