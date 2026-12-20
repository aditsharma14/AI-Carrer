# Strict type checking of JavaScript (R-16)

`npm run typecheck` (backend) runs `tsc --checkJs --strict` (config: `backend/tsconfig.check.json`) over the tenant plugin, `ai/runtime`,
`ai/client`, `modules/identity` and every `*.repository.js`, plus what they import. No `.ts` file exists; TypeScript is a root devDependency.

It is a **ratchet**: `backend/typecheck-baseline.json` holds the error count per file. CI fails if any file gets more errors, if a new file
has errors, or if a file has fewer (then run `node scripts/typecheck-ratchet.js --write` to lock the improvement in).

Measured locally (2026-12-20): 297 files in the program, 297 clean (100%), 0 errors (the ratchet baseline is empty; from 1391 errors and 39 of 119 clean on 2026-12-14). The last stretch (558 to 0) was typed with JSDoc on parameters, `Record`/`any` where a shape is open (for example Express `req`/`res`, Mongoose filters), and a cast at the use site for values the library types too narrowly; no `@ts-ignore`, `@ts-expect-error` or new `eslint-disable` was added (grep: 0 in `backend/src`). The casts are the debt that remains (239 use-site `@type {any}` casts in `backend/src`, counted with grep on 2026-12-20): they stop the compiler checking those few expressions, so the next step is replacing the casts with real types where the shape is known.

Not done: generating JSDoc typedefs from `ai/contracts/*.schema.json` (partial; recorded in docs/PROGRESS_MASTER.md).

## Types from the AI contracts

`node backend/scripts/gen-contract-types.js --write` generates `backend/src/ai/contracts/types.js` (JSDoc `@typedef`s, one per contract schema and `$defs` entry, types only) from the same `*.schema.json` files both runtimes validate against; a test fails when it is stale. Use it as `/** @type {import('../contracts/types').LlmCompleteRequest} */`. The file is part of the strict check and has no errors. It is not yet applied to the code that builds or reads those payloads, which is where most of the baseline errors are.
