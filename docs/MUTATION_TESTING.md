# Mutation testing (task 7)

Stryker (`backend/stryker.config.json`), run by the manual workflow `.github/workflows/mutation.yml` (Linux; the runner crashes natively on the Windows dev machine). Run: https://github.com/aditsharma14/AI-Carrer/actions/runs/48334409511 (2026-12-09, 490 mutants, unit suite, in place).

| file | mutation score | covered score | no coverage | survived |
|---|---|---|---|---|
| all files | 60.45 | 71.60 | 76 | 117 |
| ai/rag/fusion.js | 81.48 | 81.48 | 0 | 5 |
| plugins/tenantScope.plugin.js | 82.28 | 85.53 | 3 | 11 |
| ai/runtime/memoryStore.js (approval claim) | 73.68 | 87.50 | 6 | 4 |
| ai/agentCallback/runToken.js | 67.81 | 70.21 | 5 | 42 |
| middleware/rbac.middleware.js | 53.21 | 69.88 | 26 | 25 |
| middleware/rateLimit.middleware.js | 48.84 | 55.26 | 5 | 17 |
| middleware/auth.middleware.js | **4.35** | 13.33 | 31 | 13 |

Threshold: `break` is 55 (achieved 60.45 minus a margin), enforced whenever the workflow is run. It is not a push gate (the run takes about 30 minutes).

**Not done: killing survivors.** 117 mutants survived and 76 had no covering test. `auth.middleware.js` is the weak spot: its unit coverage is almost absent (its behaviour is exercised by the integration suite, which this run does not use). The mongo-backed approval claim (`agentRun.repository.js`) was not mutated, only the in-memory store's claim. Next: unit tests for auth, run-token verification edge cases and rbac, then re-run and raise `break`.
