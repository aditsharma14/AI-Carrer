# Architecture fitness checks (R-23)

All run in the backend unit suite (`backend/test/architectureFitness.test.js`, `backend/test/routeCoverage.test.js`).

| Rule | Where | Known exceptions (named in the test) |
|---|---|---|
| A module reaches another module's data through its repository, never its model | `architectureFitness.test.js` | identity (account export and erasure); `modules/retrieval/backfill.js` (admin re-embedding) |
| The `ai/` layer holds no model | same | `ai/rag/mongoVectorStore.js` (the adapter of the embedding collection) |
| `middleware/`, `lib/`, `routes/` hold no model | same | none |
| Repository functions take the tenant (`orgId`) first | same | identity files (global account data) and 13 deliberate cross-tenant functions: the seeker flow, the sweeper, the outbox |
| The AI service image has no database or cache driver (requirements and imports) | same | none |
| Every AI capability (8) has a JavaScript fallback file and a parity or contract test file, and the list equals `serviceClient.js` | same | none |
| Route-coverage matrix: routes named by no test cannot grow | `backend/scripts/route-coverage.js`, `docs/ROUTE_COVERAGE.md` | 4 routes named by no test (listed in the matrix) |

Not done: a flake detector, and per-suite time budgets (recorded as partial in `docs/PROGRESS_MASTER.md`). The route-coverage matrix is by text, not by execution:
it over-counts a mention and under-counts a path built by concatenation.
