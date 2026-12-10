# Performance evidence (task 12, PARTIAL)

## Done
- **Query plans on a real MongoDB** (`backend/test/integration/queryPlans.test.js`, runs in the 3 CI integration passes): for 11 hot tenant-scoped queries (audit page, AI jobs, agent runs, resumes, resume versions, jobs, applications, ranked matches, notifications, coaching sessions, membership) each collection is seeded with 400 documents over 20 orgs and `explain('queryPlanner')` must show an IXSCAN, no COLLSCAN and, for sorted queries, no in-memory SORT. A new query that needs an index its model lacks fails this test.

## Not done (needs a real database and a stable machine; none is available in this unattended run)
- Migrations framework and migration tests.
- Benchmarks and a load script. **No latency, throughput or ops-per-request number exists in this repository**; do not quote one.
- Executed-stats checks (`totalDocsExamined / nReturned`) on production-sized data.

## Found by the plan test
- The audit-log page sorts by `(createdAt desc, _id desc)` but its index was `(orgId, createdAt)`: Mongo did an index scan **plus an in-memory SORT** (first CI run, 48634943971). The index is now `(orgId, createdAt, _id)`. Existing deployments keep the old index until it is dropped by hand; the new one is created on the next index sync.
- The actor- and action-filtered audit queries share that sort and were not covered by the test; they are probably in the same state (not verified).
