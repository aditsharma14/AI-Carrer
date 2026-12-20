# Integration testing

Real-database tests for the backend. Introduced in milestone M1.0 of the staff transformation roadmap ([`STAFF_ENGINEERING_ROADMAP.md`](STAFF_ENGINEERING_ROADMAP.md)).

The unit suite (`npm test`) mocks the Mongoose models, which is why it could not see that the tenant-isolation plugin throws on every query (TEN-01). The integration suite runs the **real Express app over HTTP** against a **real MongoDB replica set** and a **real Redis**. Nothing is mocked. AI stays on the stub provider and email on the log provider, so no test can reach a paid or external service.

## What it contains

| Path | Purpose |
| --- | --- |
| `backend/vitest.integration.config.mjs` | Separate Vitest config; runs `test/integration/**`, one file at a time (shared database) |
| `backend/test/integration/setup.js` | Points the app at the integration database before any app module loads |
| `backend/test/integration/support/safety.js` | Refuses to run unless the database name ends in `_integration` (the harness deletes all data in it) |
| `backend/test/integration/support/harness.js` | `startHarness()`: connects, builds indexes, listens on a random port, offers `request()`, `reset()`, `stop()` |
| `backend/test/integration/support/factories.js` | Seed helpers, written through the native driver so seeding never depends on the tenant plugin: users, organizations, memberships, `insertRaw` (any model's collection) and `seedTenantData` (one of every id-addressable tenant-scoped record that has an endpoint) |
| `harness.test.js` | The harness itself: replica set present, `/ready` checks MongoDB and Redis, cleanup works, the safety guard refuses unsafe databases |
| `auth.test.js` | Signup, duplicate email, validation, login, `/auth/me`, refresh rotation |
| `tenant.test.js` | Tenant resolution over HTTP: the **TEN-01 regression tests** (below) |
| `tenantPlugin.test.js` | Every method the tenant plugin guards, against real MongoDB: scoped works, unscoped is refused and changes nothing, `allowCrossTenant` works for query methods; `bulkWrite`, `insertMany` and `aggregate` guards; TEN-02 populate refusal and the scoped populate |
| `isolation.test.js` | The tenant-isolation matrix: for every tenant-scoped endpoint group, a user in tenant B cannot read or change tenant A's data, each paired with a tenant-A control |
| `validation.test.js` | API-04: signup with an empty body, a short password or an unknown role is refused 400 by the validator and creates nothing; login and createJob refuse an empty body; a numeric query is coerced (real middleware on a throwaway route, because no application route takes one) |
| `resumeEdit.test.js` | M1.2: PATCH writes a new ResumeVersion and keeps the old one; DELETE is 409 while an application points at the resume; tenant B and other users get 404 |
| `pipeline.test.js` | M1.2: the status transition map over HTTP (every legal move, every illegal one, final states), history, audit entry, `candidate:*` permission, tenant B refused, concurrent moves give one 200 and one 409 |
| `journey.test.js` | M1.2: signup, upload a real DOCX, parse (worker processor), apply, match, recruiter ranks, recruiter moves the candidate, history and audit read back |
| `atomicWrites.test.js` | DATA-03: for signup, apply, manual resume create, edit and delete, a later step is forced to fail and the native driver shows nothing from the earlier steps survived; a success path beside each |
| `sweeper.test.js` | DATA-03: an old `queued` AiJob with no BullMQ job is enqueued once; a second (or simultaneous) sweeper run adds nothing; recent and non-queued rows are left alone |
| `jobLifecycle.test.js` | JOB-01: a retried parse is shown as queued (never failed) and yields one version; failure only on the final attempt; a duplicate delivery has no side effect; compare-and-set transitions and leases; an unknown payload version fails cleanly; adding a job twice enqueues once |
| `fileLifecycle.test.js` | DATA-01: no file bytes in the queue job or the AiJob; the file is deleted after parsing and on final failure, kept between retries; expired file fails the job; legacy base64 payload still parses; TTL indexes exist with `expireAfterSeconds` 0; tenant isolation of `UploadedFile` |
| `authorization.test.js` | RBAC-01, AUTH-04: a role-by-route table against the real database (each role gets 200 or 403 as the policy says) and `GET /ai-jobs/:jobId` visible only to its creator or an `org_admin`, 404 for anyone else |
| `sessions.test.js` | SEC-02, AUTH-02, AUTH-03, SEC-06: per-device sessions, rotation, reuse revoking the family, password change ending all sessions, logout and log out everywhere, the `X-Requested-With` requirement, cookie `Path`, pinned algorithms, the 72-byte cap, login sameness in body and timing, generic signup conflict, invite sameness |
| `rateLimitShared.test.js` | SEC-05: two Express apps with separate limiters and stores over the one real Redis share a budget; keyed by tenant + user; the counter has an expiry; 429 with `Retry-After` |
| `audit.test.js` | AUD-01: one test per audited action (sign-in, password change, log out everywhere, candidate list and detail views, status change, resume deletion, invite, removal), that refused actions are not recorded, and that a failing audit store does not fail the request |
| `redisDown.test.js` | OPS-01: stops the Redis server mid-run; asserts liveness 200, readiness 503, an AI cache miss answered, an enqueue answered 503 with its AiJob marked `failed_needs_review`. Own config (`vitest.integration.redisdown.config.mjs`) and script `npm run test:integration:redis-down`, excluded from the main run, last CI step, refuses to run without `INTEGRATION_ALLOW_REDIS_SHUTDOWN=1` |

HTTP uses Node's built-in `fetch`. No `supertest` is needed and none was added (it was checked first: it is not a dependency of this repository).

## Running it

You need a MongoDB **replica set** and a Redis. The database name must end in `_integration`.

```powershell
# from the repository root, with Docker available
docker run -d --name ai-mongo -p 27017:27017 mongo:7 --replSet rs0 --bind_ip_all
docker exec ai-mongo mongosh --quiet --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'localhost:27017'}]})"
docker run -d --name ai-redis -p 6379:6379 redis:7-alpine

cd backend
$env:INTEGRATION_MONGODB_URI = "mongodb://localhost:27017/ai_career_integration?directConnection=true"
npm run test:integration
```

### The whole suite, locally, the way CI runs it (use this before every push)

```
cd backend
npm run test:integration:local        # add --keep to leave the containers running
```

`backend/scripts/integration-local.js` brings up `docker-compose.integration.yml` (a MongoDB 7 replica set on host port 27117, Redis 7 on 6380, and the Python AI service
on 5101 built from `ai_service/`, started with its own provider key aimed at the fake loopback "Groq" the tests start), then runs every pass the CI job runs, in the same order:

1. flags off;
2. the AI service flags on with the service UP (the service must have served the calls);
3. the flags on with the service DOWN (the JavaScript fallback must have served them);
4. the Redis outage test, last, because it shuts Redis down.

It prints each pass's `Test Files` and `Tests` lines, then a summary, and exits non-zero if any pass failed. The ports are not the defaults so it never collides with a MongoDB or Redis you
already run. It needs Docker; without it the script says so and stops. The first run builds the service image.

**Without Docker (decided 2026-12-08, left as is).** A MongoDB replica set can be had without Docker (a plain `mongod --replSet` works; `mongodb-memory-server` would also do it, as a new dependency), but that is one of four things the suite needs. The suite also exercises real Redis (BullMQ queues and workers, the cache, rate-limit counters, the Redis-down test) and, in passes 2 and 3, the Python AI service. No in-memory stand-in reproduces BullMQ's Redis scripts, so a Docker-less run would execute different code paths from CI, which is the gap the script exists to close. Without Docker, run the unit suite locally and read the integration result from CI.

Why this exists: a push once reached CI with an integration assertion that a local run of only the new test files could not see (`retrieval.test.js` listed the AI service flags exactly).
Running the files you touched is not the suite; this is.

`npm test` is unchanged and never needs a database: the integration directory is excluded from the unit config.

Without `INTEGRATION_MONGODB_URI` the suite stops immediately with an explanatory error. This is deliberate: a developer's real `MONGODB_URI` is never used.

## CI

The `integration` job in `.github/workflows/ci.yml` runs on every pull request and every push to `main`.

- **Redis 7** is an Actions service container with a `redis-cli ping` health check.
- **MongoDB 7** is started with `docker run ... --replSet rs0` in a step, then initiated as a single-node replica set, then polled until a writable primary exists. This is a container but not an Actions `services:` entry, because service containers cannot pass the `--replSet` argument.
- The job fails if MongoDB does not start or no primary is elected (the logs are printed), then installs dependencies and runs `npm run test:integration`.

## TEN-01 and TEN-02 in this suite, and what green means

**History.** M1.0 shipped `tenant.test.js` with a *known-defect* block that asserted the bug (`next is not a function`, tenant resolution answering 500) and the target behavior written as `it.fails`. So a green job then meant "the harness sees the defect", not "fixed".

**Since M1.1** (branch `m1.1-tenant-safety-net`) the transition is done: the known-defect block is deleted, every `it.fails(` is `it(`, and the assertions are unchanged. A green `integration` job now means tenant isolation really works against MongoDB:

- `tenant.test.js`: the TEN-01 regression tests (tenant resolved, memberships listed, foreign `X-Org-Id` refused);
- `tenantPlugin.test.js`: scoped, unscoped and opt-out per guarded method, plus TEN-02 (an unmatched populate of a scoped model is refused; the scoped populate joins the tenant's own version and never another's);
- `isolation.test.js`: the per-endpoint matrix, including `GET /resumes/:id` returning the version (TEN-02 end to end).

TEN-01 and TEN-02 close **only** when that is true on `main`: merged, and the `integration` job green on `main` with these tests running. That was shown on 2026-12-04 (runs 46264011923 and 47279969816, 5 files and 54 tests each), so both are CLOSED; see the progress file.

The unit tests `test/tenantScopePlugin.test.js` and `test/populateScoping.test.js` run in `npm test` without a database. They catch most regressions early, but they do not replace the real-database proof.

## Tenant-isolation rules for new code

The primary mechanism is the convention: every repository method takes `orgId` first and puts it in the filter. The plugin (`backend/src/plugins/tenantScope.plugin.js`) is the safety net, and it cannot see everything. Rules:

| Operation | What the plugin does | What new code must do |
| --- | --- | --- |
| `find`, `findOne`, `findOneAndUpdate`, `findOneAndDelete`, `findOneAndReplace`, `updateOne`, `updateMany`, `replaceOne`, `deleteOne`, `deleteMany`, `countDocuments`, `distinct` (and `findById`, `findByIdAndUpdate`, `exists`, built on them) | Refuses a filter without `orgId` unless the query passes `{ allowCrossTenant: true }` | Put `orgId` in the filter. Use `allowCrossTenant` only for a deliberate global read, with a comment saying why (there are four today) |
| `populate` of a tenant-scoped model | Refuses it (populate runs an unscoped `find`) | Use `populate({ path, match: { orgId } })`. `test/populateScoping.test.js` fails otherwise, and also fails on any populate form it cannot check |
| `bulkWrite` | Refuses the whole batch if any op's filter (or an `insertOne` document) lacks `orgId`. No opt-out | Put `orgId` in every op's filter and in every `$set` of an upsert |
| `insertMany` | Refuses the batch if any document lacks `orgId`. No opt-out | Set `orgId` on every document |
| `aggregate` | Refuses unless the first stage is `$match` with `orgId`. No opt-out | Start with `{ $match: { orgId, ... } }`. A later `$lookup`, `$graphLookup` or `$unionWith` into another scoped collection must carry its own `orgId` condition: **not checked by the plugin; a review rule** |
| `create`, `save` | Not hooked | `orgId` is `required: true` on every scoped schema, so validation rejects a document without one. Keep it that way for new scoped models |
| Native driver (`Model.collection`) | Not seen at all | Only for intentionally global or maintenance work, explicit in the code and in review |

## Limits of this suite

- It covers signup, login, session refresh, tenant resolution, the tenant plugin per method, and cross-tenant attempts per endpoint group. Full user journeys (upload, apply, matching through the worker) arrive with later milestones.
- The isolation matrix records two cross-tenant attempts that answer `204` (removing another tenant's membership) and `200` with an empty list (another tenant's job candidates) rather than `404`: the scoped query matches nothing, and the tests assert that no data changes or leaks.
- The seeded users use bcrypt cost 4 for speed; the app's own signup path still uses cost 12.
- It does not test the queue worker. Deletion, transactions and the queue purge are covered by `accountLifecycle.test.js` (reset and verification tokens, enumeration, re-authentication, export, erase with a residue scan of every collection, last-admin refusal). It runs in all three modes and uses `EMAIL_PROVIDER=dev`.
- The first full run in CI is the first time these tests execute against a real MongoDB; see the milestone report for what was and was not run locally.

## Email through a real SMTP server (Mailpit)

`docker-compose.integration.yml` and the CI integration job also start Mailpit (host ports 1125 SMTP, 8125 API). `backend/test/integration/mailpit.test.js` switches the transport to SMTP before the config loads, has the real email processor send a password-reset mail, reads it back from Mailpit's HTTP API and follows its link to reset the password; it also checks no mail is sent for an unknown address. Every other integration file keeps the in-memory `dev` transport.
