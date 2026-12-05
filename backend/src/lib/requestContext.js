// The id of the request being served, available anywhere below the HTTP layer without threading it through every function
// signature. The AI service client reads it so one request is one story across Node and the Python service.
const { AsyncLocalStorage } = require('node:async_hooks');

const storage = new AsyncLocalStorage();

const runWithRequestId = (requestId, fn) => storage.run({ requestId }, fn);
const currentRequestId = () => storage.getStore()?.requestId;

module.exports = { runWithRequestId, currentRequestId };
