# Simulated game day

This exercise starts the full Compose stack in an isolated project, applies synthetic faults, and drives the authenticated resume-read and career-coach endpoints. It never uses real accounts, user data, model keys, or deployments. Results are labeled **CI runner, simulated incident** and are not production performance evidence.

## Provisional targets

**Provisional targets, SIMULATED, set by the owner on 2026-12-12; ratchet after two green runs.**

| Measure | Target |
|---|---:|
| Steady load window | 60 seconds |
| Fault schedule | AI service kill, Redis restart, Mongo slow, queue backlog; about 10 seconds apart |
| Load-endpoint error rate outside each fault window | At most 2% |
| Read-endpoint p95 outside the Mongo-slow fault (CI runner) | At most 1,500 ms |
| Read-endpoint p95 during the Mongo-slow fault | At most the injected delay plus 1,500 ms; evaluate only with at least 10 samples |
| Accepted AI job loss | 0 |
| Accepted AI job resolution | Terminal state or observed retry within 120 seconds after queue-fault end |
| Recovery per fault | At most 30 seconds after the injected fault ends |
| AI-service kill behavior | AI route returns the JavaScript fallback, not a 5xx |

These are game-day acceptance targets only. They are not production SLOs.

## Run and evidence

The `Simulated game day` workflow (`.github/workflows/gameday.yml`) runs manually and nightly, and stops scheduled execution after two successful runs. It is not part of push CI. The runner starts `docker-compose.yml` with the test-only `docker-compose.gameday.yml` overlay and an isolated Compose project, then tears down that project. The Mongo failpoint is enabled only in that overlay.

The runner records timestamped read latency/status samples, fault windows and recovery times, AI fallback behavior, and every accepted backlog job. It issues a 20-request concurrent read burst during the Mongo fault so the p95 check has enough samples. It also writes `backend/gameday-timeline.json`, a timestamp-ordered per-request trace with method, route, status, error message, phase, and seconds since the latest fault ended; the workflow uploads this trace when a game-day job fails. `backend/gameday-results.json` is uploaded for every run. `backend/test/gamedayMeasurements.test.js` checks the measurement gates and target boundaries. Job resolution is measured separately for each accepted job from worker unpause. The report must be reviewed before recording any measured result here or writing a findings-based postmortem.

## Results

The first simulated run, [49001117940](https://github.com/aditsharma14/AI-Carrer/actions/runs/49001117940), passed every check except Mongo-slow read p95: **4,045 ms across 2 samples**. The owner determined the original fixed 4,000 ms target was miscalibrated. The revised check compares p95 to the actual injected delay plus 1,500 ms, and treats fewer than 10 in-window reads as **insufficient samples** (neutral: neither pass nor fail). The runner now issues 20 concurrent resume reads during the Mongo fault to collect enough samples. This first failure remains evidence and counts as one finding.

The first run with the revised target, [49002603679](https://github.com/aditsharma14/AI-Carrer/actions/runs/49002603679), also failed the Mongo-slow p95 check: **4,050 ms across 12 samples**, against a 2,500 ms target (1,000 ms injected delay + 1,500 ms). All other checks passed. The added 20-request burst keeps every in-window read in the p95 calculation while increasing the sample set; no slow sample is discarded and the target is unchanged.

The next run, [49006740662](https://github.com/aditsharma14/AI-Carrer/actions/runs/49006740662), failed the outside-fault error-rate check at **12.5% (8 of 64 reads)**. Mongo-slow p95 passed at **1,037 ms over 22 reads**. Whether those errors occurred within 30 seconds after a fault ended is pending the per-request timeline diagnosis; no threshold or error-window rule is changed before that evidence is reviewed.

Record each subsequent successful workflow run ID, event type, artifact link, measured values, and any failures here. Do not copy simulated CI-runner numbers into production claims.

## Not measured

Production traffic, real-provider performance, cloud MongoDB/Redis behavior, multi-instance fairness, and production job-loss risk are not measured by this exercise.
