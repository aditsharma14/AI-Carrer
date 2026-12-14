# Mutation notes (T4)

## Claims-path mutation, measured in CI (real MongoDB), run 49372121119 (2026-12-14)

| File | Score | Killed | Survived | NoCoverage | Floor (score minus about 3) |
| --- | --- | --- | --- | --- | --- |
| `agentRun.repository.js` | 96.55 | 28 | 1 | 0 | 93 |
| `aiJob.repository.js` | 95.71 | 67 | 3 | 0 | 92 |

Before: run 49132167197 measured 8 killed / 1 survived / 20 NoCoverage and 14 / 2 / 39 (the claims tests only called `claim` and `claimAwaiting`); run 49350123611 scored 27.59 and 20.00, which failed the aiJob floor of 22. What changed: `backend/test/integration/repositoryTransitions.test.js` (every function, stored-row assertions, cross-tenant assertions) is now part of the claims mutation config.
Floors in `backend/mutation-thresholds.json` were 24 and 22; they are now 93 and 92. The unit-group floors are unchanged (not re-measured in this run).

## What is not killed, per function

| Function | Surviving mutant | Why it cannot (or did not) die |
| --- | --- | --- |
| `agentRun.claimAwaiting` | `{ new: false }` replaced by `{}` | Equivalent mutant: `new: false` is Mongoose's default, so removing it changes nothing. No test can tell them apart. |
| `aiJob.findStaleQueued` | `.sort({ updatedAt: 1 })` replaced by `{}`, and the `.sort(...)` call removed | Equivalent in practice: the query is served by the compound index `{ status: 1, updatedAt: 1 }` (aiJob.model.js), which already returns rows in `updatedAt` order, so the sort is redundant for this filter. A behavioural test cannot kill it unless that index is dropped. |
| `aiJob.markFailed` | `'queued'` in `$in: ['queued', 'processing']` replaced by `""` | Killable: no test failed a row that was still `queued`. A test for it was added after this run (`repositoryTransitions.test.js`); the next mutation run will show whether the score rises. The floor was set from the measured number, not from this expected gain. |

Every other function (`create`, `appendStep`, `finish`, `setAwaiting`, `findByIdScoped`, `claim`, `complete`, `release`, `listFailed`, `requeueFailed`) had no survivors and no NoCoverage mutants in this run.

## Full unit Stryker run

Run 49372121119 `mutation` job (the 7-file unit group) failed in its initial test pass, before any mutant ran: Stryker prepends `// @ts-nocheck` to source files in place, and `test/contractTypes.test.js` compared the generated `types.js` to the file byte for byte. The test now ignores that one leading line. The earlier failure of run 49350123611 (same job) was `test/envSchema.test.js` seeing the injected `__STRYKER_ACTIVE_MUTANT__` name; also fixed. Neither fix has had a mutation run yet: the unit-group scores are not re-measured.

## Needs owner
The unit-group floors (`fusion.js`, `tenantScope.plugin.js`, ...) after a green full Stryker run.
