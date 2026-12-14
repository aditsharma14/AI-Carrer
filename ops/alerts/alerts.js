// Alert rules as code. This file is the source of truth; `node ops/alerts/generate.js` writes ops/alerts/prometheus-rules.yml
// and backend/test/alerts.test.js fails if the YAML drifts, if an alert has no runbook section, or if an expression
// names a metric the backend does not export. SLO targets are in docs/SLOS.md. Thresholds are starting points
// (no production traffic data exists), not measured values.
const EXTERNAL_METRICS = ['probe_success']; // from a blackbox probe of GET /ready, not exported by the backend

const alerts = [
  { alert: 'ApiNotReady', expr: 'probe_success{job="api-ready"} == 0', for: '2m', severity: 'page', slo: 'availability', runbook: 'ready-returns-503', summary: 'GET /ready has failed for 2 minutes' },
  { alert: 'HighErrorRate', expr: 'sum(rate(http_requests_total{status_class="5xx"}[5m])) / sum(rate(http_requests_total[5m])) > 0.02', for: '5m', severity: 'page', slo: 'availability', runbook: 'high-5xx-error-rate', summary: '5xx responses above 2% of requests' },
  { alert: 'SlowRequests', expr: 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{route!~".*(ai|coach|match|score).*"}[5m]))) > 2', for: '10m', severity: 'ticket', slo: 'latency', runbook: 'slow-responses', summary: 'p95 above 2 s on non-AI routes' },
  { alert: 'AiBreakerOpen', expr: 'max by (provider) (ai_circuit_breaker_state) == 2', for: '5m', severity: 'ticket', slo: 'ai-fallback', runbook: 'ai-features-fail-or-are-slow', summary: 'An AI provider circuit breaker has been open for 5 minutes' },
  { alert: 'AiFallbackRateHigh', expr: 'sum(rate(ai_fallbacks_total[10m])) / sum(rate(ai_calls_total[10m])) > 0.2', for: '10m', severity: 'ticket', slo: 'ai-fallback', runbook: 'ai-features-fail-or-are-slow', summary: 'More than 20% of AI calls served by a fallback provider' },
  { alert: 'QueueBacklog', expr: 'max by (queue) (queue_jobs{state="waiting"}) > 100', for: '10m', severity: 'ticket', slo: 'jobs', runbook: 'queue-backlog', summary: 'Waiting jobs above 100 for 10 minutes' },
  { alert: 'FailedJobsRising', expr: 'sum by (queue) (delta(queue_jobs{state="failed"}[15m])) > 0', for: '15m', severity: 'ticket', slo: 'jobs', runbook: 'failed-jobs-rising', summary: 'Failed jobs increasing (attempts exhausted)' },
  { alert: 'AiSpendHigh', expr: 'sum(increase(ai_cost_usd_total[1d])) > 20', for: '30m', severity: 'ticket', slo: 'cost', runbook: 'ai-spend-above-budget', summary: 'Daily AI cost above the 20 USD placeholder budget' },
];

module.exports = { alerts, EXTERNAL_METRICS };
