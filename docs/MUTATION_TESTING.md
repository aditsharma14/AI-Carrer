# Mutation testing (task 7)

Stryker, run by `.github/workflows/mutation.yml` on Linux: **nightly at 02:17 UTC** (cron) and on manual dispatch. The local Windows runner crashes natively (exit 3221225477), so it is not run locally. Per-file floors live in `backend/mutation-thresholds.json` and are enforced by `backend/scripts/check-mutation.js` (the job fails below any file's floor); Stryker's own global `break` is 90 (`backend/stryker.config.json`; every unit file scored 96.30 to 100 in run 50532484281). Floors are the achieved score minus about 3 points and only go up.

## Unit job (run 48408915213, 2026-12-09, 490 mutants, whole unit suite, in place)

| file | before | after | floor | survived | no coverage |
|---|---|---|---|---|---|
| all files | 60.45 | **81.63** | 78 (global break) | 73 | 17 |
| middleware/auth.middleware.js | 4.35 | **97.83** | 94 | 1 | 0 |
| middleware/rbac.middleware.js | 53.21 | **96.40** | 93 | 4 | 0 |
| middleware/rateLimit.middleware.js | 48.84 | **79.07** | 76 | 6 | 3 |
| plugins/tenantScope.plugin.js | 82.28 | 82.28 | 79 | 11 | 3 |
| ai/rag/fusion.js | 81.48 | 81.48 | 78 | 5 | 0 |
| ai/runtime/memoryStore.js (in-memory approval claim) | 73.68 | 73.68 | 70 | 4 | 6 |
| ai/agentCallback/runToken.js | 67.81 | 98.63 (run 48622322165, after C2) | 95 | 2 | 0 |

The gains come from three new unit test files (`authMiddleware.test.js`, `rbacMiddleware.test.js`, `rateLimitTier.test.js`) written against the surviving mutants.

## Mongo-backed claims, on a real database (same run, job `mutation-claims`)

Mutates `agentRun.repository.js` (the approval claim) and `aiJob.repository.js` (the job claim) with `test/integration/concurrency.test.js` only (`vitest.integration.mutation.config.mjs`, MongoDB 7 replica set and Redis, 2 repetitions per race).

| file | score | floor | killed | survived | no coverage |
|---|---|---|---|---|---|
| agentRun.repository.js | 27.59 | 24 | 8 | 1 | 20 |
| aiJob.repository.js | 25.45 | 22 | 14 | 2 | 39 |

Read this carefully: the **covered** score is 88.89% and 87.50%, so the compare-and-set methods the test exercises (`claimAwaiting`, `claim`) are well protected; the low whole-file score is because the other methods in those files (create, step append, finish, release, list and so on) are not exercised by this test file and count as "no coverage". Their behaviour is tested elsewhere in the integration suite, but that suite was not run under mutation (too slow per mutant).

## Not done

- After C2 (run 48622322165): unit job 90.82% overall (was 81.63); 33 survivors left (runToken 2, tenantScope 11, rateLimit 6, fusion 5, memoryStore 4). Claims job unchanged (27.59 / 25.45 whole-file).
- The remaining repository methods were not mutated under their own tests.
- Floors are not a push gate (a run takes about 30 minutes); they gate the nightly run.
