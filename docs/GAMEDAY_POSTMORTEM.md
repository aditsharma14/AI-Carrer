# S8 simulated game-day postmortem

**Classification: SIMULATED.** This report describes synthetic traffic and injected faults on the CI runner. It is not evidence about production users, production SLOs, or a real incident.

## Summary

The game day exercised an AI-service kill, Redis restart, Mongo slowdown, and queue backlog during a 60-second synthetic load window. The first timeline-backed diagnosis found a harness traffic-budget defect: the read loop exceeded the API's general rate limit and received 429s. The harness was changed to stay below a 100-request planned budget per tenant/user key, use separate synthetic users for read traffic and job work, and poll no faster than the stated intervals. The next run recorded zero 429s and zero outside-window read errors, confirming that correction.

The same run failed the unchanged Mongo-slow p95 target. The artifact evidence locates the 4,050 ms `/api/v1/resumes` read at `atMs=30,522`, 521 ms after the Mongo fault marker at `30,001` ms; it was the first-started read in the concurrent Mongo burst. The run did not have an explicit four-second Mongo connection or pool timeout configured in `backend/src`, and the evidence does not establish a driver-inherent cause. S7 therefore remains red with the measured latency as an unresolved simulated finding. The conditional second run was not started, and no target was raised or waived.

## Event record

1. [49001117940](https://github.com/aditsharma14/AI-Carrer/actions/runs/49001117940) measured Mongo p95 at 4,045 ms over two samples against the original fixed 4,000 ms cap. The owner judged the cap miscalibrated and set the current rule: injected delay + 1,500 ms, evaluated only with at least 10 samples.
2. [49002603679](https://github.com/aditsharma14/AI-Carrer/actions/runs/49002603679) measured 4,050 ms over 12 Mongo-window reads against a 2,500 ms target. One read stalled at 4.05 s while the remaining 11 were 1,010–1,023 ms.
3. [49006740662](https://github.com/aditsharma14/AI-Carrer/actions/runs/49006740662) failed the outside-window error-rate check at 12.5% (8/64); Mongo p95 was 1,037 ms over 22 reads.
4. [49008993420](https://github.com/aditsharma14/AI-Carrer/actions/runs/49008993420) included a per-request timeline. It showed all eight errors were HTTP 429 on `GET /api/v1/resumes`, from 54.568 to 59.495 seconds, 9.895 to 14.822 seconds after the queue fault ended. They were within the owner-approved 30-second recovery window. The harness had sent about 136 general-tier requests per tenant/user key in under a minute, above the 120/minute limiter. This was a test-load budget defect, not evidence of a resilience defect. The owner-approved measurement window includes the 30 seconds after each fault; the 2% error limit remains unchanged outside those windows.
5. [49074494827](https://github.com/aditsharma14/AI-Carrer/actions/runs/49074494827) exercised the request-budget fix. It recorded zero 429s, zero outside-window read errors over 10 samples, 130 ms outside-window read p95, successful JavaScript fallback, and six terminal `done` jobs (maximum resolution 12.045 s). It failed the unchanged Mongo-slow p95 check at 4,050 ms over 21 samples against 2,500 ms. The first-started 4,050 ms read was `GET /api/v1/resumes` at `atMs=30,522`, 521 ms after the fault marker at `30,001` ms; it was part of the 20-request burst, whose reads took about 4.03–4.05 seconds. In run 49002603679, the 4,050 ms sample started at `atMs=32,126`, 2,125 ms after the same-relative fault marker, following the first burst reads at about 1 second. These repeated measurements establish a real simulated gate failure, not threshold noise. The run had only 10 eligible outside-window reads, so the harness now collects 20 post-recovery reads per synthetic user and enforces a 40-sample minimum.

During the Redis restart, `/ready` returned 503 and then 200 503 ms later on run 49008993420 (504 ms on 49074494827). Measured recovery in 49074494827 was 758 ms for the AI service, 507 ms for Redis, 10 ms for Mongo, and 2,016 ms for the queue. These were all within the 30-second recovery target. No accepted jobs were lost, and the AI JavaScript fallback was served during the AI-service kill.

The application Mongo connection in `backend/src/config/db.js` calls `mongoose.connect(env.mongoUri)` with no connection options. A search of `backend/src` found no configured `serverSelectionTimeoutMS`, `socketTimeoutMS`, heartbeat, or pool-checkout timeout that accounts for four seconds. The Mongo list endpoint uses one `find` operation. The available artifacts do not establish that the latency is inherent to the driver or identify another lower-level cause; no timeout value was changed and no unproven code fix was applied. The p95 gate remains failing pending an owner decision.

## Impact and detection

There was no external traffic, user data, or production service involved. The first three runs surfaced (a) an initially miscalibrated Mongo threshold, (b) a repeatable slow Mongo-window result, and (c) a synthetic rate-limit failure. The request timeline distinguished the latter as harness-generated 429s during the approved recovery interval. The fixed harness then produced zero 429s. The unchanged Mongo p95 gate caught a separate unresolved latency result and correctly kept the run red.

## Follow-up and disposition

- Keep all owner-set thresholds unchanged; do not treat HTTP 429 as success. Continue reporting total 429s separately and fail on any 429 outside a fault/recovery window.
- Keep the planned per-key load below 100 general requests per 60 seconds, with distinct synthetic users; the load key is budgeted at 96 and the job key at 88. Collect 20 post-recovery reads per user to provide at least 40 outside-fault samples, and retain the budget/sample-floor regression tests.
- Preserve the failed 4,050 ms Mongo p95 result and investigate the injected-fault behavior before proposing any target change. The first-started burst read and its timing are documented above; the evidence does not establish a driver-inherent cause.
- S7 has no green run. Since the first post-fix run failed, the “run it a second time if green” condition was not met; this postmortem records the findings without another tuning run.

## Evidence limits

All measurements are from a single CI-runner Compose stack and synthetic data. They do not measure production traffic, multi-instance behavior, cloud MongoDB/Redis latency, or real-provider performance. The run proves the exercised fault paths and recorded outcomes only; it is not a production-readiness sign-off.
