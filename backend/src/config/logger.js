// A deliberately tiny logger — no external dependency. It does exactly one
// useful thing beyond `console.log`: every line is JSON with a `requestId`
// attached, so in production you can grep one request's entire journey
// (route -> service -> AI call -> DB write) out of a sea of concurrent logs.
const { currentTenant } = require('../lib/requestContext');
const LEVELS = ['error', 'warn', 'info', 'debug'];

// LOG_LEVEL=error|warn|info|debug hides anything less severe. The default
// (debug) prints everything, which is the behaviour before this existed. Read
// per call, so tests and scripts can change it without reloading the module.
/**
 * @param {string} level
 */
function enabled(level) {
  const configured = LEVELS.indexOf(process.env.LOG_LEVEL || '');
  return LEVELS.indexOf(level) <= (configured === -1 ? LEVELS.length - 1 : configured);
}

// Log lines must not carry personal data (R-PII). Values under these keys are replaced, and anything shaped like an
// email address is masked wherever it appears in a string. Only plain objects and arrays are walked (to a bounded depth);
// Error objects and other class instances pass through unchanged so existing behaviour is kept.
const SENSITIVE_KEY = /^(email|e-mail|phone|mobile|name|fullname|firstname|lastname|password|passwd|secret|token|accesstoken|refreshtoken|authorization|cookie|set-cookie|apikey|api_key|resumetext|rawtext)$/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const isPlain = (/** @type {unknown} */ value) => value !== null && typeof value === 'object' && (Object.getPrototypeOf(value) === Object.prototype || Array.isArray(value));

/**
 * @param {any} value
 * @param {number} [depth]
 * @returns {any}
 */
function redact(value, depth = 0) {
  if (typeof value === 'string') return value.replace(EMAIL, '[email]');
  if (!isPlain(value) || depth > 4) return value;
  if (Array.isArray(value)) return value.map((/** @type {any} */ item) => redact(item, depth + 1));
  /** @type {Record<string, any>} */
  const out = {};
  for (const [key, item] of Object.entries(value)) out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : redact(item, depth + 1);
  return out;
}

/**
 * @param {string} level
 * @param {any} requestId
 * @param {any} message
 * @param {any} meta
 */
function formatLine(level, requestId, message, meta) {
  const tenant = currentTenant();
  return JSON.stringify({
    ts: new Date().toISOString(),
    level,
    requestId: requestId || undefined,
    tenant: tenant || undefined,
    message: redact(message),
    ...redact(meta),
  });
}

/**
 * @typedef {(message: any, meta?: any) => void} LogFn
 * @typedef {{ error: LogFn, warn: LogFn, info: LogFn, debug: LogFn, child: (requestId?: string) => Logger }} Logger
 */

/**
 * @param {string} [requestId]
 * @returns {Logger}
 */
function makeLogger(requestId) {
  const logger = /** @type {Logger} */ (/** @type {unknown} */ ({}));

  for (const level of LEVELS) {
    logger[/** @type {'error' | 'warn' | 'info' | 'debug'} */ (level)] = (/** @type {any} */ message, /** @type {any} */ meta) => {
      if (!enabled(level)) return;
      const line = formatLine(level, requestId, message, meta);
      // errors go to stderr so they're easy to separate from normal traffic
      // logs in any log aggregator (CloudWatch, Datadog, etc.)
      if (level === 'error') process.stderr.write(line + '\n');
      else process.stdout.write(line + '\n');
    };
  }

  // requestId.middleware.js calls this to get a logger scoped to one request.
  logger.child = (/** @type {string | undefined} */ childRequestId) => makeLogger(childRequestId);
  return logger;
}

// Default export: an unscoped logger for use during boot, before any request exists.
module.exports = Object.assign(makeLogger(), { makeLogger, redact });
