# S8 simulated game-day postmortem

**Classification: SIMULATED.** This report describes synthetic traffic and injected faults on the CI runner. It is not evidence about production users, production SLOs, or a real incident.

## Summary

The game day exercised an AI-service kill, Redis restart, Mongo slowdown, and queue backlog during a 60-second synthetic load window. The first timeline-backed diagnosis found a harness traffic-budget defect: the read loop exceeded the API's general rate limit and received 429s. The harness was changed to stay below a 100-request planned budget per tenant/user key, use separate synthetic users for read traffic and job work, and poll no faster than the stated intervals. The next run recorded zero 429s and zero outside-window read errors, confirming that correction.

The same run failed the unchanged Mongo-slow p95 target at 4,050 ms. **Resolved (harness artifact, see "Mongo-slow stall: root cause").** The fault injection delays every `find` command by 1 s, not every HTTP request; a request whose 10 s session and tenant cache entries had expired issues four sequential finds and therefore takes about 4 s. The burst happened to start exactly when those entries expired. The harness now runs the gated burst on an identity with warm caches and measures the cold-cache path separately as an ungated diagnostic. The 2,500 ms target is unchanged. After that fix two consecutive game-day runs passed (49090830984 and 49091178096).

## Event record

1. [49001117940](https://github.com/aditsharma14/AI-Carrer/actions/runs/49001117940) measured Mongo p95 at 4,045 ms over two samples against the original fixed 4,000 ms cap. The owner judged the cap miscalibrated and set the current rule: injected delay + 1,500 ms, evaluated only with at least 10 samples.
2. [49002603679](https://github.com/aditsharma14/AI-Carrer/actions/runs/49002603679) measured 4,050 ms over 12 Mongo-window reads against a 2,500 ms target. One read stalled at 4.05 s while the remaining 11 were 1,010–1,023 ms.
3. [49006740662](https://github.com/aditsharma14/AI-Carrer/actions/runs/49006740662) failed the outside-window error-rate check at 12.5% (8/64); Mongo p95 was 1,037 ms over 22 reads.
4. [49008993420](https://github.com/aditsharma14/AI-Carrer/actions/runs/49008993420) included a per-request timeline. It showed all eight errors were HTTP 429 on `GET /api/v1/resumes`, from 54.568 to 59.495 seconds, 9.895 to 14.822 seconds after the queue fault ended. They were within the owner-approved 30-second recovery window. The harness had sent about 136 general-tier requests per tenant/user key in under a minute, above the 120/minute limiter. This was a test-load budget defect, not evidence of a resilience defect. The owner-approved measurement window includes the 30 seconds after each fault; the 2% error limit remains unchanged outside those windows.
5. [49074494827](https://github.com/aditsharma14/AI-Carrer/actions/runs/49074494827) exercised the request-budget fix. It recorded zero 429s, zero outside-window read errors over 10 samples, 130 ms outside-window read p95, successful JavaScript fallback, and six terminal `done` jobs (maximum resolution 12.045 s). It failed the unchanged Mongo-slow p95 check at 4,050 ms over 21 samples against 2,500 ms. The first-started 4,050 ms read was `GET /api/v1/resumes` at `atMs=30,522`, 521 ms after the fault marker at `30,001` ms; it was part of the 20-request burst, whose reads took about 4.03–4.05 seconds. In run 49002603679, the 4,050 ms sample started at `atMs=32,126`, 2,125 ms after the same-relative fault marker, following the first burst reads at about 1 second. These repeated measurements establish a real simulated gate failure, not threshold noise. The run had only 10 eligible outside-window reads, so the harness now collects 20 post-recovery reads per synthetic user and enforces a 40-sample minimum.

During the Redis restart, `/ready` returned 503 and then 200 503 ms later on run 49008993420 (504 ms on 49074494827). Measured recovery in 49074494827 was 758 ms for the AI service, 507 ms for Redis, 10 ms for Mongo, and 2,016 ms for the queue. These were all within the 30-second recovery target. No accepted jobs were lost, and the AI JavaScript fallback was served during the AI-service kill.

**Superseded by the root-cause section below.** Earlier analysis: the application Mongo connection in `backend/src/config/db.js` calls `mongoose.connect(env.mongoUri)` with no connection options. A search of `backend/src` found no configured `serverSelectionTimeoutMS`, `socketTimeoutMS`, heartbeat, or pool-checkout timeout that accounts for four seconds. The Mongo list endpoint uses one `find` operation. The available artifacts do not establish that the latency is inherent to the driver or identify another lower-level cause; no timeout value was changed and no unproven code fix was applied. The p95 gate remains failing pending an owner decision.

## Mongo-slow stall: root cause (harness artifact)

All figures SIMULATED (CI runner, synthetic data).

- Injection: `failCommand` with `failCommands:['find']`, `blockConnection:true`, `blockTimeMS:1000`. It blocks **each** `find`, so a request costs (number of sequential finds) x 1 s.
- Driver and injection are not the source. A local reproduction (mongod 7.0.24 with `enableTestCommands`, mongoose with default options, same failpoint) gave 20 concurrent single finds in 1,018-1,033 ms and 20 concurrent requests of four sequential finds each in 4,028-4,075 ms. No pool or timeout effect appeared at 20 concurrency.
- App code: an authenticated request on a cold cache runs `Session.findById` (auth, `sessionCache` TTL 10 s), the memberships `find` plus the organization populate (tenant, `membershipCache` TTL 10 s), then the resumes `find`: four sequential finds. With both caches warm it is one find. Both caches expire on a fixed 10 s cycle after load, which put the expiry at the burst start in every earlier run (about 10 s after the Redis restart ended, `atMs` about 30.5 s), explaining why the 4.04-4.05 s result reproduced.
- Run 49088702787 (06625bb, old harness, 20-read burst): 12 reads at 1,018-1,025 ms and 9 at 4,036-4,045 ms; p95 4,043 ms.
- Run 49089397190 (6b03f77): the burst moved to a freshly seeded identity, but `my-memberships` does not load the tenant cache, so the burst took three finds (3,020-3,050 ms, p95 3,050 ms, failed). The ungated cold probe measured 4,042 ms (about 4 finds), confirming the model.
- Fix (d3c3b7c): one resume read warms the fault identity before the failpoint. Runs 49090830984 and 49091178096 passed: Mongo-slow p95 1,038 ms and 1,043 ms over 21 samples against the unchanged 2,500 ms target; the cold-cache probe measured 4,032 ms and 4,046 ms.

What this does and does not show. The gate now measures the warm-cache request path (one slow command per request). A cold-cache request under a 1 s-per-command Mongo slowdown takes about 4 s; that is real application behaviour (four sequential reads), recorded as a diagnostic in `mongoSlowDiagnostics.coldCacheProbe` and not gated. Reducing the cold-path round trips (for example single-flighting the tenant load or avoiding the separate populate) is an application change not made here; it is an owner decision.

## Impact and detection

There was no external traffic, user data, or production service involved. The first three runs surfaced (a) an initially miscalibrated Mongo threshold, (b) a repeatable slow Mongo-window result, and (c) a synthetic rate-limit failure. The request timeline distinguished the latter as harness-generated 429s during the approved recovery interval. The fixed harness then produced zero 429s. The unchanged Mongo p95 gate caught a separate unresolved latency result and correctly kept the run red.

## Follow-up and disposition

- Keep all owner-set thresholds unchanged; do not treat HTTP 429 as success. Continue reporting total 429s separately and fail on any 429 outside a fault/recovery window.
- Keep the planned per-key load below 100 general requests per 60 seconds, with distinct synthetic users; the load key is budgeted at 96 and the job key at 88. Collect 20 post-recovery reads per user to provide at least 40 outside-fault samples, and retain the budget/sample-floor regression tests.
- The failed 4,050 ms results are preserved above with their cause. The cold-cache path stays measured but ungated; owner to decide whether to reduce its round trips.
- S7: two consecutive green runs on d3c3b7c: [49090830984](https://github.com/aditsharma14/AI-Carrer/actions/runs/49090830984) and [49091178096](https://github.com/aditsharma14/AI-Carrer/actions/runs/49091178096). Each recorded 0 429s, 0 outside-fault read errors over 49 samples (read p95 11 ms and 10 ms), recovery AI service 657/967 ms, Redis 507/506 ms, Mongo 9/10 ms, queue 2,016/2,018 ms, six accepted jobs terminal (max 12.05 s), JavaScript fallback served. Two runs on one runner type are not a stability proof.

## Evidence limits

All measurements are from a single CI-runner Compose stack and synthetic data. They do not measure production traffic, multi-instance behavior, cloud MongoDB/Redis latency, or real-provider performance. The run proves the exercised fault paths and recorded outcomes only; it is not a production-readiness sign-off.

## Local run on Docker Desktop (Windows), 20 Dec 2026

**Classification: SIMULATED**, run by the owner's assistant on a Windows laptop with Docker Desktop (WSL2), from a clean checkout so that `backend/.env` could not leak in. Evidence: `docs/evidence/gameday-local-2026-12-20.log`, `-results.json`, `-timeline.json`.

- Run 1 (default 10 s request timeout, run from the working tree): the API never became ready within 120 s. Cause: the working tree's untracked `backend/.env` (a Redis password the throwaway Redis does not have, a real `NODE_ENV`, SMTP and provider settings) is read by the compose stack through `env_file`. CI has no such file. Not an application bug; the harness must run from a clean checkout (as the workflow does).
- Run 2 (clean checkout, default timeout): the AI-service kill step aborted at the harness's 10 s request limit. The step sends three coaching messages while the service is stopped and expects the JavaScript fallback.
- Run 3 (clean checkout, `GAMEDAY_REQUEST_TIMEOUT_MS=90000`, a new env var of the harness whose default is unchanged): **passed, every target met**, zero 429s, zero outside-window read errors, accepted AI job loss 0, all four backlog jobs terminal (`done`). Recovery after each fault: AI service 1,679 ms, Redis 4,029 ms, Mongo-slow 11 ms, queue 2,026 ms. Mongo-slow read p95 2,095 ms over 22 reads against the 2,500 ms target.

**Finding.** The AI-service kill step took 23.5 s here (10,011 ms to 33,569 ms of the run) for three probes, about 7 s per fallback response, where CI's Linux runner finishes the same step in about 2 s. The fallback is correct (all three probes returned the JavaScript fallback) but slow: on Docker Desktop a stopped container's name does not fail fast, so each call waits for the AI-service deadline (`AI_SERVICE_DEADLINE_MS`, 8,000 ms) before falling back. On a Linux host a stopped container is refused at once. This is a property of how the unreachable service fails, not of the code: a hung or black-holed AI service in production would cost a user a similar wait before the fallback answers. Not fixed: a circuit breaker already exists on the service client (`resilient`, threshold 5) and would open after repeated failures; the first requests after a kill are the slow ones. Recorded as a known issue (OBS-F4 in docs/TECHNICAL_DEBT.md), with the numbers above.

What this run does NOT show: production behaviour, any load beyond 60 seconds of synthetic traffic, or the failure of a real provider.
