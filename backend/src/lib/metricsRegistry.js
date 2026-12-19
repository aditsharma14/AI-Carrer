const client = require('prom-client');

// Prometheus metrics, served at GET /metrics (see app.js). They answer the
// questions an on-call engineer asks first: is it slow, is it erroring, is the
// AI provider the problem, is the queue backing up, what is it costing.
//
// A private registry, not prom-client's global one, so tests and the worker
// process never see each other's counters.
const registry = new client.Registry();
client.collectDefaultMetrics({ register: registry }); // CPU, memory, event-loop lag, GC

const reg = { registers: [registry] };

module.exports = { client, registry, reg };
