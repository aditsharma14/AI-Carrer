# Performance evidence (task 12)

## Done
- **Query plans on a real MongoDB** (`backend/test/integration/queryPlans.test.js`, runs in the 3 CI integration passes): for 11 hot tenant-scoped queries (audit page, AI jobs, agent runs, resumes, resume versions, jobs, applications, ranked matches, notifications, coaching sessions, membership) each collection is seeded with 400 documents over 20 orgs and `explain('queryPlanner')` must show an IXSCAN, no COLLSCAN and, for sorted queries, no in-memory SORT. A new query that needs an index its model lacks fails this test.

## Migrations (`backend/src/migrations`, `npm run migrate -- up|down|status [--dry-run] [--steps N]`)
- Versioned (`0001_name`), recorded in `schema_migrations` with a checksum; an edited applied migration is refused; dry-run writes nothing and reports an estimate; `down` runs newest first and refuses up front if any needed `down` is missing.
- 0001 swaps the three audit-log indexes for ones that carry `_id` (the in-memory sort found below).
- Tests: `test/migrations.test.js` (8, fake db: run twice, dry-run, down, up again, crash between work and record, edited migration, malformed list, first deploy) and `test/integration/migrations.test.js` (the same cycle on a real MongoDB, CI only).

## Benchmarks (`npm run bench`, CI gate `npm run bench:check`)
- Six hot pure functions and two scaling cases, timed against a calibration loop in the same process. Gate: a case fails at 4x its committed normalised baseline (`bench/baseline.json`), or if 4x the input costs more than 10x the time. The gate is coarse on purpose: a shared CI runner is noisy, so it catches an accidental O(n^2) or a large slowdown, not a 10% drift.
- Local reading (Windows dev machine, Node 24): bm25 over 100 docs 3.6 ms; 4x the documents cost 4.5-5.9x the time (about linear). These are not production numbers.

## Local load script (`npm run load:local`)
- Runs the API in-process and hits `/health` with 32 concurrent clients for 4 s. **Local, not production, liveness route only (no database, no auth, no real work)**: 12,896 requests, 3,222 req/s, p50 9.0 ms, p95 16.6 ms, p99 22.6 ms, all 200. It says nothing about any route that touches MongoDB, Redis or a model. Use `--url` against a server you started for those.

## Still not measured
- Any latency, throughput or ops-per-request number for a route that uses MongoDB, Redis or an AI call; production-sized data (`totalDocsExamined / nReturned`).

## Found by the plan test
- The audit-log page sorts by `(createdAt desc, _id desc)` but its index was `(orgId, createdAt)`: Mongo did an index scan **plus an in-memory SORT** (first CI run, 48634943971). The index is now `(orgId, createdAt, _id)`. Existing deployments keep the old index until it is dropped by hand; the new one is created on the next index sync.
- The actor- and action-filtered audit queries, and the cursor (second-page) forms of all three, are now in the plan test and their indexes carry `_id` too.

## Staging in CI (R8): full stack, E2E, 60-second load, SLO assertions
**CI runner, not production.** Synthetic data, stub AI provider, a shared GitHub Actions runner (2-4 vCPU VM). Workflow `staging.yml` (started by hand), run [49268549752](https://github.com/aditsharma14/AI-Carrer/actions/runs/49268549752) on commit c70447e. The stack (API, worker, MongoDB, Redis, web) is built in the run from the same Dockerfiles `release.yml` publishes; it is not pulled from the registry because no release image exists before a tag.

| measured (`backend/scripts/staging-load.js`) | value | SLO asserted (docs/SLOS.md) |
|---|---|---|
| E2E journeys (Playwright, 2 specs) | 2 passed in 12.4 s | pass |
| load window | 60.8 s, 6 synthetic identities, 800 ms think time, one queued ATS request per identity every 10 s | - |
| requests | 450 (7.41 per second): 414 x 200, 36 x 202, no 429, no 5xx | zero 429; availability 99.5% |
| availability (not 5xx) | 100% | 99.5% |
| non-AI latency, 414 requests | p50 7.2 ms, p95 15.7 ms, p99 23.1 ms, max 26.3 ms | p95 under 2000 ms |
| accepted background jobs | 36 accepted, 36 terminal, 0 failed, slowest 88 ms after the window | all terminal within 120 s |

Not measured: anything near saturation (7 requests a second is a floor, chosen to stay under the API's own per-caller and per-address limits, not a capacity figure); real AI provider latency (stub provider); cold-cache requests under a slow database (see the game-day postmortem); a single run, so no variance. The load shape is closed-loop, so latency under overload is not shown. The AI-service and fallback SLOs are not exercised.
