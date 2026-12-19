const { client, reg } = require('./metricsRegistry');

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


module.exports = { TENANT_LABEL_CAP, tenantLabel, resetTenantLabels, tenantRequests, tenantAiCalls, tenantAiTokens, tenantAiCost };
