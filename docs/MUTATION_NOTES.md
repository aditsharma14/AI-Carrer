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

## The size gate failed the initial run, three times (2026-12-22)

Runs 50766102059, 51017939490 and 51040344734 (`mutation` job) stopped in Stryker's initial test pass on "file size gate > no source file in backend/src or ai_service/src is over the limit", before any mutant ran. The first guess (the instrumentation switch code makes the 7 mutated files longer) was wrong: instrumented, the longest of them is 216 lines. The cause, found by running the same dry run on Linux in a `node:22` container, was the same one as in run 49372121119 above: Stryker's default `disableTypeChecks` adds `// @ts-nocheck` as the first line of **every** `src/` and `test/` file in the sandbox, not only the mutated ones, and `backend/src/modules/identity/accountData.service.js` is exactly 300 lines, so it became 301. Instead of teaching one more test to ignore the line, both Stryker configs now set `"disableTypeChecks": false` (this project runs no TypeScript checker in the mutation run), held by `backend/test/mutationGate.test.js`; the size limit is unchanged. The failing assertion now names the files and their line counts, and the workflow's "Name the failing test" step copies the failing tests' names from Stryker's log into the job summary. The Linux dry run then passed: "Initial test run succeeded. Ran 1571 tests". Note for later: `accountData.service.js` sits at the limit of 300 lines.

## Unit group, run 50532484281 (after the targeted tests)

Scores are in `docs/evidence/mutation/run-50532484281-scores.txt`. Before the new tests (nightly run 50462883249): memoryStore 73.68, rateLimit 78.57, tenantScope 82.28, fusion 81.48. After: memoryStore 100.00, rateLimit 100.00, tenantScope 100.00, fusion 96.30, runToken 98.63, auth 97.83, rbac 96.40. Floors were raised to the measured value minus about three points (`backend/mutation-thresholds.json`).

| File | Surviving mutant | Why it cannot (or did not) die |
| --- | --- | --- |
| `fusion.js` | `a.id < b.id` replaced by `a.id <= b.id` in the tie-break | Equivalent: two ranked items never share an id, so `<` and `<=` give the same order. |
| `auth.middleware.js` | a string literal replaced by `"Stryker was here!"` | Not a behaviour: the literal is the `'use strict'`-style marker line that Stryker itself rewrites. |
| `rbac.middleware.js` | two `["Stryker was here"]` array replacements and two conditional mutants on the path-segment guard | The array ones sit on error-message lists no test inspects; the segment guard is `segments.length >= 1` where the empty case is unreachable through the router. Listed here, not yet killed. |

## Needs owner
Nothing for the unit group. Stryker itself cannot run on the owner's Windows machine (its test child process crashes, see `docs/evidence/mutation/stryker-crashes-locally-on-windows.txt`), so mutation scores come from the CI workflow `mutation.yml`.
