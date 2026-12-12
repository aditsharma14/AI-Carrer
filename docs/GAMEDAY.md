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
| Read-endpoint p95 during the Mongo-slow fault | At most 4,000 ms |
| Accepted AI job loss | 0 |
| Accepted AI job resolution | Terminal state or observed retry within 120 seconds after queue-fault end |
| Recovery per fault | At most 30 seconds after the injected fault ends |
| AI-service kill behavior | AI route returns the JavaScript fallback, not a 5xx |

These are game-day acceptance targets only. They are not production SLOs.

## Run and evidence

The `Simulated game day` workflow (`.github/workflows/gameday.yml`) runs manually and nightly, and stops scheduled execution after two successful runs. It is not part of push CI. The runner starts `docker-compose.yml` with the test-only `docker-compose.gameday.yml` overlay and an isolated Compose project, then tears down that project. The Mongo failpoint is enabled only in that overlay.

The runner records timestamped read latency/status samples, fault windows and recovery times, AI fallback behavior, and every accepted backlog job. It writes `backend/gameday-results.json`, which the workflow uploads as an artifact. `backend/test/gamedayMeasurements.test.js` checks the measurement gates and target boundaries. Job resolution is measured separately for each accepted job from worker unpause. The report must be reviewed before recording any measured result here or writing a findings-based postmortem.

## Results

No game-day run has been measured yet. Record each successful workflow run ID, event type, artifact link, measured values, and any failures here. Do not copy simulated CI-runner numbers into production claims.

## Not measured

Production traffic, real-provider performance, cloud MongoDB/Redis behavior, multi-instance fairness, and production job-loss risk are not measured by this exercise.
