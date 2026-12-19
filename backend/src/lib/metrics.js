const crypto = require('node:crypto');
const client = require('prom-client');
const env = require('../config/env');
const { estimateCostUsd } = require('../ai/client/pricing');
const { currentTenant } = require('./requestContext');

// Prometheus metrics, served at GET /metrics (see app.js). They answer the
// questions an on-call engineer asks first: is it slow, is it erroring, is the
// AI provider the problem, is the queue backing up, what is it costing.
//
// A private registry, not prom-client's global one, so tests and the worker
// process never see each other's counters.
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry }); // CPU, memory, event-loop lag, GC

const reg = { registers: [registry] };

// ------------------------------------------------------------- tenants
// R7. Usage and AI spend per tenant (organization), so "who is costing what" is a query, not a log search. A tenant id is an opaque
// ObjectId, not personal data. Label cardinality is bounded: the first TENANT_LABEL_CAP distinct tenants seen by this process get their
// own series, every later one is folded into "other" (an unbounded label would exhaust memory in Prometheus). Work with no tenant in
// scope (a queue worker, a public route) is "none". Per-process: sum across instances in the query, and a restart reassigns the cap.
const TENANT_LABEL_CAP = 50;
const seenTenants = new Set();
/**
 * @param {any} id
 */
function tenantLabel(id) {
  if (!id) return 'none';
  const key = String(id);
  if (seenTenants.has(key)) return key;
  if (seenTenants.size < TENANT_LABEL_CAP) {
    seenTenants.add(key);
    return key;
  }
  return 'other';
}
const resetTenantLabels = () => seenTenants.clear();
const tenantRequests = new client.Counter({
  name: 'tenant_requests_total',
  help: 'API requests per tenant and status class (at most 50 tenants get their own series; the rest are "other")',
  labelNames: ['tenant', 'status_class'],
  ...reg,
});
const tenantAiCalls = new client.Counter({
  name: 'tenant_ai_calls_total',
  help: 'AI provider calls per tenant and outcome',
  labelNames: ['tenant', 'outcome'],
  ...reg,
});
const tenantAiTokens = new client.Counter({
  name: 'tenant_ai_tokens_total',
  help: 'AI tokens per tenant and direction',
  labelNames: ['tenant', 'direction'],
  ...reg,
});
const tenantAiCost = new client.Counter({
  name: 'tenant_ai_cost_usd_total',
  help: 'Estimated AI spend in USD per tenant, from AI_PRICING (providers without a price are not counted)',
  labelNames: ['tenant'],
  ...reg,
});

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
 * @param {() => void} next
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

// ------------------------------------------------------------------ AI
const aiCalls = new client.Counter({
  name: 'ai_calls_total',
  help: 'AI calls by provider and outcome (success, error, invalid_output)',
  labelNames: ['provider', 'outcome'],
  ...reg,
});
const aiDuration = new client.Histogram({
  name: 'ai_call_duration_seconds',
  help: 'AI call latency by provider',
  labelNames: ['provider'],
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120],
  ...reg,
});
const aiTokens = new client.Counter({
  name: 'ai_tokens_total',
  help: 'Tokens used by provider and direction',
  labelNames: ['provider', 'direction'],
  ...reg,
});
const aiCost = new client.Counter({
  name: 'ai_cost_usd_total',
  help: 'Estimated AI spend in USD, from AI_PRICING (providers without a price are not counted)',
  labelNames: ['provider'],
  ...reg,
});
const aiFallbacks = new client.Counter({
  name: 'ai_fallbacks_total',
  help: 'Calls served by a fallback provider because the primary failed',
  ...reg,
});
const BREAKER_STATE = { closed: 0, half_open: 1, open: 2 };
// Read on every scrape, so it is always current. Required lazily to avoid a
// load-time cycle (aiClient reports into this module).
new client.Gauge({
  name: 'ai_circuit_breaker_state',
  help: 'Per-provider circuit breaker: 0 closed, 1 half-open, 2 open',
  labelNames: ['provider'],
  ...reg,
  collect() {
    this.reset();
    const states = require('../ai/client/aiClient').getBreakerStates();
    for (const [provider, { state }] of Object.entries(states)) this.set({ provider }, BREAKER_STATE[state]);
  },
});

/**
 * @param {{ provider: any, outcome: any, latencyMs: any, tokensIn?: any, tokensOut?: any }} param0
 */
function observeAiCall({ provider, outcome, latencyMs, tokensIn = 0, tokensOut = 0 }) {
  aiCalls.inc({ provider, outcome });
  if (latencyMs !== undefined) aiDuration.observe({ provider }, latencyMs / 1000);
  if (tokensIn) aiTokens.inc({ provider, direction: 'in' }, tokensIn);
  if (tokensOut) aiTokens.inc({ provider, direction: 'out' }, tokensOut);
  const cost = estimateCostUsd(provider, tokensIn, tokensOut);
  if (cost) aiCost.inc({ provider }, cost);
  const tenant = tenantLabel(currentTenant());
  tenantAiCalls.inc({ tenant, outcome });
  if (tokensIn) tenantAiTokens.inc({ tenant, direction: 'in' }, tokensIn);
  if (tokensOut) tenantAiTokens.inc({ tenant, direction: 'out' }, tokensOut);
  if (cost) tenantAiCost.inc({ tenant }, cost);
}
const observeFallback = () => aiFallbacks.inc();

// ----------------------------------------------------------- retrieval
// Embedding calls are the cost of semantic search; the aim (RAG-01, PERF-01) is that a
// search or a job feed costs at most ONE per request, so this counter should track
// searches, not documents. `input_type` is 'query' (search time) or 'document' (an embed job).
const embeddingCalls = new client.Counter({
  name: 'embedding_calls_total',
  help: 'Embedding provider calls by provider, input type (query or document) and outcome',
  labelNames: ['provider', 'input_type', 'outcome'],
  ...reg,
});
const embeddingTexts = new client.Counter({
  name: 'embedding_texts_total',
  help: 'Texts sent to the embedding provider (a batch counts each text)',
  labelNames: ['provider', 'input_type'],
  ...reg,
});
const vectorSearchDuration = new client.Histogram({
  name: 'vector_search_duration_seconds',
  help: 'Vector store search latency (docs/adr/0009 sets the 200 ms budget)',
  labelNames: ['store'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.2, 0.5, 1, 2.5, 5],
  ...reg,
});
const vectorSearchTruncated = new client.Counter({
  name: 'vector_search_truncated_total',
  help: 'Searches that hit the candidate cap: the signal that an index is now worth it (docs/adr/0009)',
  labelNames: ['store'],
  ...reg,
});
const retrievalDegraded = new client.Counter({
  name: 'retrieval_degraded_total',
  help: 'Retrievals answered without semantic ranking, by feature and reason',
  labelNames: ['feature', 'reason'],
  ...reg,
});

const semanticCache = new client.Counter({
  name: 'ai_semantic_cache_total',
  help: 'Semantic cache lookups by feature and result (hit or miss); hit rate = hit / (hit + miss)',
  labelNames: ['feature', 'result'],
  ...reg,
});
const deprecatedCalls = new client.Counter({
  name: 'api_deprecated_calls_total',
  help: 'Calls to routes marked deprecated (middleware/deprecation.middleware.js); a route is removed only when this reaches zero',
  labelNames: ['route'],
  ...reg,
});
/**
 * @param {{ route: any }} param0
 */
const observeDeprecatedCall = ({ route }) => deprecatedCalls.inc({ route });
/**
 * @param {{ feature: any, hit: any }} param0
 */
const observeSemanticCache = ({ feature, hit }) => semanticCache.inc({ feature, result: hit ? 'hit' : 'miss' });

/**
 * @param {{ provider: any, inputType?: any, outcome: any, texts?: any }} param0
 */
function observeEmbedding({ provider, inputType = 'unspecified', outcome, texts = 1 }) {
  embeddingCalls.inc({ provider, input_type: inputType, outcome });
  if (outcome === 'success') embeddingTexts.inc({ provider, input_type: inputType }, texts);
}
/**
 * @param {{ store: any, seconds: any, truncated: any }} param0
 */
function observeVectorSearch({ store, seconds, truncated }) {
  vectorSearchDuration.observe({ store }, seconds);
  if (truncated) vectorSearchTruncated.inc({ store });
}
const observeRetrievalDegraded = (/** @type {any} */ feature, /** @type {any} */ reason) => retrievalDegraded.inc({ feature, reason });

// ----------------------------------------------------------- AI service
// Calls to the Python AI service (docs/adr/0013), by capability and outcome, and how often a capability was
// answered WITHOUT it (the JavaScript fallback, or a 503): the number to alert on when the service is unhealthy.
const aiServiceCalls = new client.Counter({
  name: 'ai_service_calls_total',
  help: 'Calls to the AI service by capability and outcome (success, timeout, unreachable, unauthorized, rejected, bad_response, breaker_open)',
  labelNames: ['capability', 'outcome'],
  ...reg,
});
const aiServiceDuration = new client.Histogram({
  name: 'ai_service_call_duration_seconds',
  help: 'AI service call latency by capability',
  labelNames: ['capability'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
  ...reg,
});
const aiServiceDegraded = new client.Counter({
  name: 'ai_service_degraded_total',
  help: 'Requests a capability served WITHOUT the AI service, by capability, reason and mode (fallback, unavailable); llm.complete also reports providers_exhausted',
  labelNames: ['capability', 'reason', 'mode'],
  ...reg,
});
new client.Gauge({
  name: 'ai_service_circuit_breaker_state',
  help: 'AI service circuit breaker: 0 closed, 1 half-open, 2 open',
  ...reg,
  collect() {
    const state = require('../ai/serviceClient').getBreakerState();
    if (state) this.set(BREAKER_STATE[state] ?? 0);
  },
});
/**
 * @param {{ capability: any, outcome: any, latencyMs: any }} param0
 */
function observeAiService({ capability, outcome, latencyMs }) {
  aiServiceCalls.inc({ capability, outcome });
  if (latencyMs !== undefined) aiServiceDuration.observe({ capability }, latencyMs / 1000);
}
/**
 * @param {{ capability: any, reason: any, mode: any }} param0
 */
const observeAiServiceDegraded = ({ capability, reason, mode }) => aiServiceDegraded.inc({ capability, reason, mode });

// ---------------------------------------------------------------- agents
// The agent runtime (ai/runtime) reports every run and tool call. "Why did that run stop" is the
// `reason` label: answered, a budget (max_steps, max_tokens, max_time, max_tool_calls_per_step),
// approval_needed, model_error.
const agentRuns = new client.Counter({
  name: 'agent_runs_total',
  help: 'Agent runs by agent, final status and reason',
  labelNames: ['agent', 'status', 'reason'],
  ...reg,
});
const agentSteps = new client.Histogram({
  name: 'agent_run_steps',
  help: 'Model calls per agent run',
  labelNames: ['agent'],
  buckets: [1, 2, 3, 4, 5, 6, 8, 10],
  ...reg,
});
const agentToolCalls = new client.Counter({
  name: 'agent_tool_calls_total',
  help: 'Agent tool calls by agent, tool and outcome (ok, or the error code)',
  labelNames: ['agent', 'tool', 'outcome'],
  ...reg,
});
const agentBudgetExhausted = new client.Counter({
  name: 'agent_budget_exhausted_total',
  help: 'Agent runs ended by a budget, by agent and which budget',
  labelNames: ['agent', 'budget'],
  ...reg,
});
const agentApprovalWaits = new client.Counter({
  name: 'agent_approval_waits_total',
  help: 'Agent runs paused for the user to approve a write',
  labelNames: ['agent'],
  ...reg,
});

/**
 * @param {{ agent: any, status: any, reason: any, steps: any }} param0
 */
function observeAgentRun({ agent, status, reason, steps }) {
  agentRuns.inc({ agent, status, reason: reason || 'none' });
  if (status === 'awaiting_approval') agentApprovalWaits.inc({ agent });
  else agentSteps.observe({ agent }, steps);
  if (status === 'budget_exceeded') agentBudgetExhausted.inc({ agent, budget: reason });
}
/**
 * @param {{ agent: any, tool: any, outcome: any }} param0
 */
const observeAgentTool = ({ agent, tool, outcome }) => agentToolCalls.inc({ agent, tool, outcome });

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
  registry, httpMetrics, metricsHandler, observeAiCall, observeFallback, registerQueueDepth,
  observeEmbedding, observeVectorSearch, observeRetrievalDegraded, observeAiService, observeAiServiceDegraded,
  observeAgentRun, observeAgentTool, observeSemanticCache, observeDeprecatedCall, resetTenantLabels, TENANT_LABEL_CAP,
};
