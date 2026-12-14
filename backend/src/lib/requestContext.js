// The id of the request being served, available anywhere below the HTTP layer without threading it through every function
// signature. The AI service client reads it so one request is one story across Node and the Python service.
const { AsyncLocalStorage } = require('node:async_hooks');

const storage = new AsyncLocalStorage();

const runWithRequestId = (/** @type {any} */ requestId, /** @type {any} */ fn) => storage.run({ requestId }, fn);
const currentRequestId = () => storage.getStore()?.requestId;

// The organization the request resolved to, set by the tenant middleware once membership is known, so every log line
// below it carries the tenant without passing it around. Mutates the request's own store; no effect outside a request.
const setTenant = (/** @type {any} */ tenantId) => {
  const store = storage.getStore();
  if (store && tenantId) store.tenant = String(tenantId);
};
const currentTenant = () => storage.getStore()?.tenant;

// The request's own store object, so a handler that runs later (a response 'finish' listener is not inside the request's async context)
// can still read what the request recorded. Used by the audit middleware to know whether a service already wrote an audit event.
const requestState = () => storage.getStore();
const markAudited = () => {
  const store = storage.getStore();
  if (store) store.audited = true;
};

// Work that is not an HTTP request (a queue job) runs in its tenant's context too, so logs carry the tenant and AI spend is
// attributed to it (metrics.observeAiCall reads currentTenant()). `requestId` is the id of the request that enqueued the job when known.
const runWithTenant = (/** @type {any} */ tenantId, /** @type {any} */ fn, /** @type {any} */ requestId) => storage.run({ requestId, ...(tenantId ? { tenant: String(tenantId) } : {}) }, fn);

module.exports = { runWithTenant, runWithRequestId, currentRequestId, setTenant, currentTenant, requestState, markAudited };
