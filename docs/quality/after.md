# After (DRAFT, filled in as phases finish; the final column is re-measured at Phase 10)

Every figure cites a saved output. A row marked **to re-measure** has no fresh number yet and is not claimed. Baseline: `docs/quality/before.md` (commit 07c97c8, 2026-12-19).

| Gate | Before | After | Output |
|---|---|---|---|
| Backend strict types | 121 files in program, 57 clean, 1296 errors | 297 of 297 files clean, 0 errors | `docs/TYPECHECK.md`, `docs/EVIDENCE.md` (E-6) |
| Frontend strict types | not checked (no types) | 212 of 212 files clean, 0 errors (JSDoc under `checkJs` strict; no `.ts` files) | `docs/evidence/frontend-typecheck-5a-2026-12-20.txt` |
| Backend unit coverage | statements 74.62, branches 74.48, functions 62.85, lines 75.3 | 75.46 / 74.49 / 63.51 / 76.1 | `docs/measurements/backend-unit-coverage-2026-12-21.json` |
| Backend coverage, unit and integration together | not measured | 92.67 / 87.16 / 91.07 / 94.03 (gate 92 / 86 / 90 / 93, in CI) | `docs/measurements/backend-coverage-merged-2026-12-21.json` |
| Frontend coverage | 59.92 / 59.59 / 44.77 / 63.68 | 93.81 / 87.93 / 91.67 / 94.69 (gate 93 / 87 / 91 / 94) | `docs/measurements/frontend-coverage-2026-12-20.json` |
| Frontend tests | 26 files, 217 passed, 12 skipped | 53 files, 482 passed, 12 skipped (the 12 skipped were already there; none added) | local run 2026-12-21 |
| Frontend bundle (gzip) | entry 125.2 kB, largest other 105.2, total 373.3 | entry 106.4, largest other 105.2, total 392.5 (budgets 110 / 112 / 400) | `frontend/scripts/check-bundle.mjs` output |
| axe in a real browser | none | zero violations on 19 pages, light and dark, no allow-list | `docs/evidence/browser-checks-2026-12-20.txt` (104 passed) |
| Lighthouse (mobile, median of 3) | none | landing performance 98, accessibility 100, best practices 96, SEO 100, LCP 960 ms, CLS 0 | `docs/measurements/lighthouse-2026-12-20.json` |
| Visual regression | none | 24 baselines made in the CI Linux image | `e2e/browser/__screenshots__/` |
| API fuzz (Schemathesis) | none | 67 of 67 operations, 3,300 cases at 100 examples per operation, 0 failures after one fix (a 500 on `targetRole`) | `docs/evidence/schemathesis-2026-12-21.txt` |
| Mutation gate | global break 78 | global break 90; every unit file between 96.30 and 100 in the last full run | `docs/evidence/mutation/run-50532484281-scores.txt` |
| Drills with postmortems | 1 (game day) | 5; the worker-kill drill found jobs lost after a crash, fixed | `docs/DRILLS.md` |
| CI jobs with a timeout | 9 of 24 (counted from the workflow files before the change) | every job (a test holds it) | `backend/test/workflowTimeouts.test.js` |
| Docs | no index | index of every document, link check as a test | `docs/README.md`, `backend/test/docsLinks.test.js` |
| Backend tests | 141 files, 1419 passed | 159 files, 1555 passed (local, 2026-12-21) | `node ops/dev/verify.js` |
| ai_service tests | 555 passed, 1 skipped | **to re-measure** | |
| Files over 300 lines | 8 files, largest 518 | **to re-measure** | |
| npm audit, pip-audit, gitleaks | see before.md | **to re-measure** | |
| Injection scanner on held-out sets | see docs/EVIDENCE.md E-12 (same author caveat) | **to re-measure** | |

## What was not done, or is weaker than it sounds
- Frontend and backend coverage gates sit just under the measured numbers; they show the tests run the code, not that the code is right.
- The injection numbers are by the same author as the rules (docs/EVIDENCE.md E-12); a blind set is owed to the fresh audit.
- No real traffic exists, so every SLO and capacity figure is a proposal or a simulation.
- Mutation testing runs nightly on Linux, not on every push, and not on Windows (the runner crashes there).
- The local Vitest start-up flake (docs/TECHNICAL_DEBT.md, FLAKE-2) has no proven cause; CI never showed it.
