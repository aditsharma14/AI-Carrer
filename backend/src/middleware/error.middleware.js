const ApiError = require('../lib/ApiError');
const { reportError } = require('../lib/errorReporter');

// The single funnel for every error in the system. A controller throws, a
// service throws, an AI provider call fails, a Mongoose validator rejects —
// all of it lands here, and the client always gets back the same shape:
// { code, message, details, requestId }. This must be registered LAST in
// app.js — Express only treats a 4-argument function as an error handler.
module.exports = function errorHandler(/** @type {any} */ err, /** @type {any} */ req, /** @type {{ set: (name: string, value: string) => void, status: (arg0: any) => { (): any; new (): any; json: { (arg0: { code: any; 
// Never leak internal error text for 5xx — the client gets a generic
// message, the real one only goes to the server-side log above.
message: any; details: any; requestId: any; }): void; new (): any; }; }; }} */ res, /** @type {any} */ _next) {
  /** @type {any} */
  let apiError = err;

  if (!(err instanceof ApiError)) {
    if (err.name === 'ValidationError') {
      apiError = ApiError.badRequest('Validation failed', err.errors);
    } else if (err.name === 'CastError') {
      apiError = ApiError.badRequest(`Invalid value for ${err.path}`);
    } else if (err.type === 'entity.too.large') {
      apiError = new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large'); // body-parser: over the JSON limit (R5)
    } else if (err.type === 'entity.parse.failed' || err.type === 'encoding.unsupported') {
      apiError = ApiError.badRequest('Malformed request body'); // body-parser: not valid JSON (R5)
    } else if (err.code === 11000) {
      apiError = ApiError.conflict('Duplicate resource');
    } else {
      apiError = ApiError.internal(err.message);
    }
  }

  const log = req.log || console;
  log.error('request failed', {
    statusCode: apiError.statusCode,
    code: apiError.code,
    message: apiError.message,
    stack: err.stack,
  });

  // Optional, off unless SENTRY_DSN is set; never throws or waits (lib/errorReporter.js). Server errors only.
  const busy = apiError.retryAfterSeconds !== undefined; // full, not broken: say so, and do not page anyone
  if (apiError.statusCode >= 500 && !busy) reportError(err, { requestId: req.requestId, tenant: req.tenant?.id, route: req.route?.path });

  if (busy) res.set('Retry-After', String(apiError.retryAfterSeconds));
  res.status(apiError.statusCode).json({
    code: apiError.code,
    // Never leak internal error text for 5xx — the client gets a generic
    // message, the real one only goes to the server-side log above.
    message: apiError.statusCode >= 500 && !busy ? 'Internal server error' : apiError.message,
    details: apiError.statusCode >= 500 && !busy ? undefined : apiError.details,
    requestId: req.requestId,
  });
};
