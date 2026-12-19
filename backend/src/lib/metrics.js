const crypto = require('node:crypto');
const env = require('../config/env');
const { client, registry, reg } = require('./metricsRegistry');
const { TENANT_LABEL_CAP, tenantLabel, resetTenantLabels, tenantRequests } = require('./metricsTenants');
const ai = require('./metricsAi');

// Prometheus metrics, served at GET /metrics (see app.js). Split by area: metricsRegistry.js (the private registry), metricsTenants.js
// (per-tenant series), metricsAi.js (AI, retrieval, AI service, agents); this file keeps HTTP, queue depth and the endpoint, and
// re-exports everything so `require('lib/metrics')` is unchanged.

// ---------------------------------------------------------------- HTTP
// Labelled with the matched ROUTE PATTERN ("/jobs/:jobId"), never the raw URL.
// A raw URL would create a new time series for every id and exhaust memory.
const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency by route',
  labelNames: ['method', 'route', 'status_class'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  ...reg,
});
const httpRequests = new client.Counter({
  name: 'http_requests_total',
  help: 'HTTP requests by route and status class',
  labelNames: ['method', 'route', 'status_class'],
  ...reg,
});

/**
 * @param {{ method: any; route: { path: any; }; tenant: { id: any; }; }} req
 * @param {{ on: (arg0: string, arg1: () => void) => void; statusCode: number; }} res
 * @param {import('express').NextFunction} next
 */
function httpMetrics(req, res, next) {
  const stop = httpDuration.startTimer();
  res.on('finish', () => {
    const labels = {
      method: req.method,
      route: req.route?.path || 'unmatched', // 404s and scanners all share one label
      status_class: `${Math.floor(res.statusCode / 100)}xx`,
    };
    stop(labels);
    httpRequests.inc(labels);
    tenantRequests.inc({ tenant: tenantLabel(req.tenant?.id), status_class: labels.status_class });
  });
  next();
}

// -------------------------------------------------------------- queues
// Backlog per queue and job state: the number to alert on when workers fall
// behind. Registered by the processes that own the queues (server.js,
// worker.js) rather than at import, so loading this file never needs Redis.
let queueGaugeRegistered = false;
/**
 * @param {() => { [s: string]: any; } | ArrayLike<any>} getQueues
 */
function registerQueueDepth(getQueues) {
  if (queueGaugeRegistered) return;
  queueGaugeRegistered = true;
  new client.Gauge({
    name: 'queue_jobs',
    help: 'Jobs per queue and state',
    labelNames: ['queue', 'state'],
    ...reg,
    async collect() {
      this.reset();
      await Promise.all(
        Object.entries(getQueues()).map(async ([name, queue]) => {
          try {
            const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
            for (const [state, value] of Object.entries(counts)) this.set({ queue: name, state }, value);
          } catch {
            // Redis unreachable: omit this queue rather than failing the scrape.
          }
        })
      );
    },
  });
}

// -------------------------------------------------------------- endpoint
// Off in production unless METRICS_TOKEN is set (metrics reveal internals, and a
// scrape endpoint on the public internet should never be open by default). With
// a token, requests need `Authorization: Bearer <token>`.
/**
 * @param {any} header
 * @param {string} token
 */
function tokenMatches(header, token) {
  const expected = Buffer.from(`Bearer ${token}`);
  const given = Buffer.from(header || '');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

/**
 * @param {{ get: (arg0: string) => any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; end: { (): any; new (): any; }; set: { (arg0: string, arg1: string): { (): any; new (): any; end: { (): any; new (): any; }; }; new (): any; }; }; set: (arg0: string, arg1: string) => void; end: (arg0: string) => any; }} res
 */
async function metricsHandler(req, res) {
  const token = env.metricsToken;
  if (!token && env.nodeEnv === 'production') return res.status(404).end();
  if (token && !tokenMatches(req.get('authorization'), token)) {
    return res.status(401).set('WWW-Authenticate', 'Bearer').end();
  }
  res.set('Content-Type', registry.contentType);
  return res.end(await registry.metrics());
}

module.exports = {
  registry, httpMetrics, metricsHandler, registerQueueDepth, resetTenantLabels, TENANT_LABEL_CAP,
  observeAiCall: ai.observeAiCall, observeFallback: ai.observeFallback, observeEmbedding: ai.observeEmbedding,
  observeVectorSearch: ai.observeVectorSearch, observeRetrievalDegraded: ai.observeRetrievalDegraded,
  observeAiService: ai.observeAiService, observeAiServiceDegraded: ai.observeAiServiceDegraded,
  observeAgentRun: ai.observeAgentRun, observeAgentTool: ai.observeAgentTool, observeSemanticCache: ai.observeSemanticCache,
  observeDeprecatedCall: ai.observeDeprecatedCall,
};
