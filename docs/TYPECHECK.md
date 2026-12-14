# Strict type checking of JavaScript (R-16)

`npm run typecheck` (backend) runs `tsc --checkJs --strict` (config: `backend/tsconfig.check.json`) over the tenant plugin, `ai/runtime`,
`ai/client`, `modules/identity` and every `*.repository.js`, plus what they import. No `.ts` file exists; TypeScript is a root devDependency.

It is a **ratchet**: `backend/typecheck-baseline.json` holds the error count per file. CI fails if any file gets more errors, if a new file
has errors, or if a file has fewer (then run `node scripts/typecheck-ratchet.js --write` to lock the improvement in).

Measured locally (2026-12-14): 121 files in the program, 51 clean (42.1%), 1336 errors in 70 files (started at 1391 errors and 39 of 119 clean; sixteen small files were fully typed with JSDoc, plus the generated contract types).
Most errors are missing JSDoc `@param` types (TS7006/TS7031); the biggest files are accountData.service.js, runtime.js, aiClient.js, identity.service.js.

Not done: generating JSDoc typedefs from `ai/contracts/*.schema.json` (partial; recorded in docs/PROGRESS_MASTER.md).

## Types from the AI contracts

`node backend/scripts/gen-contract-types.js --write` generates `backend/src/ai/contracts/types.js` (JSDoc `@typedef`s, one per contract schema and `$defs` entry, types only) from the same `*.schema.json` files both runtimes validate against; a test fails when it is stale. Use it as `/** @type {import('../contracts/types').LlmCompleteRequest} */`. The file is part of the strict check and has no errors. It is not yet applied to the code that builds or reads those payloads, which is where most of the baseline errors are.
