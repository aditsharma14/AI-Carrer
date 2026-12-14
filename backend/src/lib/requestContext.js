// The id of the request being served, available anywhere below the HTTP layer without threading it through every function
// signature. The AI service client reads it so one request is one story across Node and the Python service.
const { AsyncLocalStorage } = require('node:async_hooks');

const storage = new AsyncLocalStorage();

const runWithRequestId = (requestId, fn) => storage.run({ requestId }, fn);
const currentRequestId = () => storage.getStore()?.requestId;

// The organization the request resolved to, set by the tenant middleware once membership is known, so every log line
// below it carries the tenant without passing it around. Mutates the request's own store; no effect outside a request.
const setTenant = (tenantId) => {
  const store = storage.getStore();
  if (store && tenantId) store.tenant = String(tenantId);
};
const currentTenant = () => storage.getStore()?.tenant;

module.exports = { runWithRequestId, currentRequestId, setTenant, currentTenant };
