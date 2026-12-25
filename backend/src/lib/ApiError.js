// One error shape for the entire app. Without this, every module invents its
// own "not found" response and the client ends up handling five different
// error formats. With it, error.middleware.js has exactly one shape to map
// to an HTTP response, no matter which layer threw.
class ApiError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} code
   * @param {string | undefined} message
   * @param {any} [details]
   */
  constructor(statusCode, code, message, details) {
    super(message);
    this.statusCode = statusCode;
    this.code = code; // machine-readable, e.g. 'NOT_FOUND' — the client can switch on this
    this.details = details; // optional extra info (e.g. Zod validation issues)
    /** @type {number | undefined} */
    this.retryAfterSeconds = undefined; // set on a "busy, try again" answer; the error middleware sends it as Retry-After
  }

  /**
   * @param {string} message
   * @param {undefined} [details]
   */
  static badRequest(message, details) {
    return new ApiError(400, 'BAD_REQUEST', message, details);
  }
  static unauthorized(message = 'Unauthorized') {
    return new ApiError(401, 'UNAUTHORIZED', message);
  }
  static forbidden(message = 'Forbidden') {
    return new ApiError(403, 'FORBIDDEN', message);
  }
  static notFound(resource = 'Resource') {
    return new ApiError(404, 'NOT_FOUND', `${resource} not found`);
  }
  /**
   * @param {string} message
   */
  static conflict(message) {
    return new ApiError(409, 'CONFLICT', message);
  }
  static tooManyRequests(message = 'Too many requests') {
    return new ApiError(429, 'RATE_LIMITED', message);
  }
  static serviceUnavailable(message = 'Service temporarily unavailable') {
    return new ApiError(503, 'SERVICE_UNAVAILABLE', message);
  }
  /**
   * The server is healthy but full: the caller should try again shortly. Not an error to report.
   * @param {number} retryAfterSeconds
   */
  static busy(retryAfterSeconds, message = 'The server is busy. Please try again in a moment.') {
    const error = new ApiError(503, 'BUSY', message);
    error.retryAfterSeconds = retryAfterSeconds;
    return error;
  }
  /**
   * The client left before the work was done, so the work was not started. Nobody reads this answer; it is for the logs and the counters.
   */
  static clientGone() {
    return new ApiError(ApiError.CLIENT_GONE_STATUS, 'CLIENT_GONE', 'The client left before the request was handled.');
  }
  /**
   * @param {undefined} [details]
   */
  static internal(message = 'Internal server error', details) {
    return new ApiError(500, 'INTERNAL', message, details);
  }
}

ApiError.CLIENT_GONE_STATUS = 499; // the status nginx uses for the same thing
module.exports = ApiError;
