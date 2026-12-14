# Service level objectives

**Status: proposed targets.** There is no production traffic, so these are starting points chosen from the simulated game-day acceptance targets (docs/GAMEDAY.md), not measured service levels. Revisit after real traffic exists. Alert rules are in `ops/alerts/alerts.js` (generated to `ops/alerts/prometheus-rules.yml`); each alert carries an `slo` label matching an id below and links to a runbook section in docs/RUNBOOK.md.

| id | SLO (30-day window) | SLI (Prometheus) | Alerts | Error budget |
|---|---|---|---|---|
| availability | 99.5% of requests are not 5xx | `1 - sum(rate(http_requests_total{status_class="5xx"}[30d])) / sum(rate(http_requests_total[30d]))`; `/ready` probe | ApiNotReady, HighErrorRate | 0.5% of requests, about 3.6 h of full outage |
| latency | 95% of non-AI requests complete in under 2 s | `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[30d])))` | SlowRequests | 5% of requests over 2 s |
| jobs | 99% of accepted background jobs reach a terminal state or a recorded retry within 120 s | `queue_jobs` waiting and failed gauges (proxy); per-job time is only measured in the game day | QueueBacklog, FailedJobsRising | 1% of jobs |
| ai-fallback | Fewer than 20% of AI calls are served by a fallback provider | `sum(rate(ai_fallbacks_total[30d])) / sum(rate(ai_calls_total[30d]))` | AiBreakerOpen, AiFallbackRateHigh | 20% of calls |
| cost | AI spend stays under the daily budget (placeholder 20 USD) | `sum(increase(ai_cost_usd_total[1d]))` (needs `AI_PRICING`) | AiSpendHigh | the budget |

## What is and is not measured

- Measured (SIMULATED, CI runner, docs/GAMEDAY_POSTMORTEM.md): 0 429s and 0 read errors outside fault windows over 49 samples, recovery of each injected fault under 30 s, six jobs terminal within 12.05 s.
- Not measured: availability, latency and fallback rate on real traffic; the `jobs` SLI per job in production; cost (prices are assumptions, docs/COST_MODEL.md).
- The 5xx, latency, fallback and cost metrics exist in `backend/src/lib/metrics.js`; the `/ready` probe needs an external blackbox probe, which is not deployed.
