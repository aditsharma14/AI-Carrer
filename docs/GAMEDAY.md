# Simulated game day

This exercise starts the full Compose stack in an isolated project, applies synthetic faults, and drives the authenticated resume-read and career-coach endpoints. It never uses real accounts, user data, model keys, or deployments. Results are labeled **CI runner, simulated incident** and are not production performance evidence.

## Provisional targets

**Provisional targets, SIMULATED, set by the owner on 2026-12-12; ratchet after two green runs.**

| Measure | Target |
|---|---:|
| Steady load window | 60 seconds |
| Fault schedule | AI service kill, Redis restart, Mongo slow, queue backlog; about 10 seconds apart |
| Load-endpoint error rate outside injected faults and their 30-second recovery windows | At most 2% |
| Read-endpoint p95 outside injected faults and their 30-second recovery windows (CI runner) | At most 1,500 ms |
| Read samples outside injected faults and their 30-second recovery windows | At least 40 |
| Read-endpoint p95 during the Mongo-slow fault | At most the injected delay plus 1,500 ms; evaluate only with at least 10 samples |
| Accepted AI job loss | 0 |
| Accepted AI job resolution | Terminal state or observed retry within 120 seconds after queue-fault end |
| Recovery per fault | At most 30 seconds after the injected fault ends |
| AI-service kill behavior | AI route returns the JavaScript fallback, not a 5xx |

These are game-day acceptance targets only. They are not production SLOs.

## Run and evidence

The `Simulated game day` workflow (`.github/workflows/gameday.yml`) runs manually and nightly, and stops scheduled execution after two successful runs. It is not part of push CI. The runner starts `docker-compose.yml` with the test-only `docker-compose.gameday.yml` overlay and an isolated Compose project, then tears down that project. The Mongo failpoint is enabled only in that overlay.

The runner records timestamped read latency/status samples, fault windows and recovery times, AI fallback behavior, and every accepted backlog job. It issues a 20-request concurrent read burst during the Mongo fault so the p95 check has enough samples. It also writes `backend/gameday-timeline.json`, a timestamp-ordered per-request trace with method, route, status, error message, phase, and seconds since the latest fault ended; the workflow uploads this trace when a game-day job fails. `backend/gameday-results.json` is uploaded for every run. `backend/test/gamedayMeasurements.test.js` checks the measurement gates and target boundaries. Job resolution is measured separately for each accepted job from worker unpause. The report must be reviewed before recording any measured result here or writing a findings-based postmortem.

## General rate-limit budget

The API's general limiter allows 120 requests per 60 seconds per tenant/user key. The harness stays under a planned ceiling of 100 per key: the load user has at most 50 paced reads at 1.2-second spacing, the 20-read Mongo burst, three AI-fallback probes, three setup requests, and 20 post-recovery reads (96 total); the separate job user has at most 30 job-status polls at 2-second spacing, eight setup/submission requests, up to 30 Mongo-recovery reads, and 20 post-recovery reads (88 total). After the final 30-second recovery window, the harness takes 20 reads for each user at 1.2-second spacing, providing at least 40 eligible outside-fault samples. The measurement unit test checks the per-key budget and the 40-sample floor. A 429 remains an error in the read error rate and is recorded separately; any 429 outside a fault or its owner-approved 30-second recovery window fails the run. The 2% error-rate target is unchanged.

## Results

Each run below is a **SIMULATED** CI game day, not production evidence:

- [49001117940](https://github.com/aditsharma14/AI-Carrer/actions/runs/49001117940) failed the original fixed Mongo p95 check at **4,045 ms over 2 reads**; the owner replaced the miscalibrated 4,000 ms cap with injected delay + 1,500 ms and a 10-sample minimum.
- [49002603679](https://github.com/aditsharma14/AI-Carrer/actions/runs/49002603679) failed Mongo p95 at **4,050 ms over 12 reads** versus 2,500 ms; one Mongo-stalled read took 4.05 s while the other 11 took 1,010–1,023 ms.
- [49006740662](https://github.com/aditsharma14/AI-Carrer/actions/runs/49006740662) failed the outside-fault error-rate check at **12.5% (8/64)**; Mongo p95 passed at **1,037 ms over 22 reads**. The later timeline run identified the same failure mode as general-tier 429s from an over-budget harness.
- [49008993420](https://github.com/aditsharma14/AI-Carrer/actions/runs/49008993420) failed with **8 HTTP 429s** on `GET /api/v1/resumes` at 54.568–59.495 s (9.895–14.822 s after the queue fault ended). All eight fall inside the owner-approved 30-second recovery window. The cause was about 136 general-tier requests per tenant/user key in under a minute, above the 120/minute limiter—not a resilience defect. This recovery interval is counted as part of the fault window; the 2% limit remains for all other requests. The trace showed `GET /ready` returned 503 during the Redis restart and recovered to 200 **503 ms later**; measured recoveries were 654 ms (AI service), 505 ms (Redis), 5 ms (Mongo), and 22 ms (queue). The JavaScript AI fallback was served and all six accepted jobs ended `done`.
- [49074494827](https://github.com/aditsharma14/AI-Carrer/actions/runs/49074494827) was the first run with the request-budget fix: **0 429s**, **0%** outside-window errors over 10 reads, and 130 ms outside-window p95; AI fallback worked and all six jobs ended `done` (maximum resolution 12.045 s). It failed only the unchanged Mongo p95 gate at **4,050 ms over 21 samples** against 2,500 ms. The results identify the 4,050 ms `GET /api/v1/resumes` sample at `atMs=30,522`; the Mongo fault marker began at `30,001`, so it started 521 ms into the fault and was the first-started read in the 20-request burst (whose requests began from 30,522–30,542 ms). The burst's reads took approximately 4.03–4.05 seconds, so the evidence is not one isolated request. Run 49002603679 also recorded a 4,050 ms read at `atMs=32,126`, 2,125 ms after its `30,001` ms fault marker, after its first burst reads completed in about 1 second. Both runs therefore preserve a repeatable simulated latency finding. No explicit four-second Mongo timeout or pool setting exists in `backend/src`; `connectDb` calls `mongoose.connect(env.mongoUri)` without options. The driver has not been established as the cause, so the source remains unresolved and the 2,500 ms gate stays failing. The 10 outside-window reads in this run were below the new 40-sample floor; the harness now collects 40 additional reads after all recovery windows. Redis readiness returned 503 and then 200 **504 ms later**. Because this run was not green, the conditional second run was not started; the failure is recorded, not waived.

The timeline also confirms that 429s are never rewritten as successful reads: every 429 is counted separately, each non-2xx response in the assessed outside-window read set contributes to its error rate, and the gate rejects any 429 outside a fault/recovery window. The revised harness uses two synthetic users and the planned per-key budgets above. Thresholds have not changed.

Record each subsequent successful workflow run ID, event type, artifact link, measured values, and any failures here. Do not copy simulated CI-runner numbers into production claims.

## Not measured

Production traffic, real-provider performance, cloud MongoDB/Redis behavior, multi-instance fairness, and production job-loss risk are not measured by this exercise.
