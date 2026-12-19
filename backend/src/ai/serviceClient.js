// Client for the Python AI service (docs/adr/0013). Node stays the product API; this is the only place that talks
// to the service, so the rules live here once:
//   - every call is signed (HMAC over timestamp, method, path and body digest; the service refuses anything else)
//   - a timeout bounds every call, and a circuit breaker fails fast while the service is down
//   - the X-Request-Id of the incoming request is forwarded, so one request is one story across both processes
//   - the request and the response are validated against the shared JSON Schema contracts (src/ai/contracts, a
//     mirror of ai_service/contracts that a test keeps identical)
//   - nothing here logs or labels a metric with request text; outcomes, capability names and ids only
//   - when a call cannot be served the capability falls back to its JavaScript implementation (counted in
//     ai_service_degraded_total), or, with no fallback, answers 503 AI_SERVICE_UNAVAILABLE.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const env = require('../config/env');
const ApiError = require('../lib/ApiError');
const { validate } = require('../lib/jsonSchema');
const { CircuitBreaker } = require('./client/circuitBreaker');
const metrics = require('../lib/metrics');
const { makeLogger } = require('../config/logger');
const { resilient, TimeoutError, CircuitOpenError } = require('../lib/resilience');

const { currentRequestId } = require('../lib/requestContext');

const CONTRACTS_DIR = path.join(__dirname, 'contracts');

// capability name -> endpoint and the schema files that govern it
const CAPABILITIES = {
  'match.skills': { path: '/v1/match/skills', request: 'match.skills.request.schema.json', response: 'match.skills.response.schema.json' },
  'match.scoreJobs': { path: '/v1/match/score-jobs', request: 'match.scoreJobs.request.schema.json', response: 'match.scoreJobs.response.schema.json' },
  'embed.texts': { path: '/v1/embed', request: 'embed.texts.request.schema.json', response: 'embed.texts.response.schema.json', timeoutKey: 'embedTimeoutMs' },
  'llm.complete': { path: '/v1/llm/complete', request: 'llm.complete.request.schema.json', response: 'llm.complete.response.schema.json' }, // the caller sets timeoutMs: a chain waits on providers
  'resume.structure': { path: '/v1/resume/structure', request: 'resume.structure.request.schema.json', response: 'resume.structure.response.schema.json' }, // timeouts set by the caller, like llm.complete
  'coach.complete': { path: '/v1/coach/complete', request: 'coach.complete.request.schema.json', response: 'llm.complete.response.schema.json' },
  'agent.run': { path: '/v1/agent/run', request: 'agent.run.request.schema.json', response: 'agent.run.response.schema.json', ownBudget: true }, // the caller sets timeoutMs: a run waits on providers and on the call-backs into Node
  'retrieval.hybrid': { path: '/v1/retrieval/hybrid', request: 'retrieval.hybrid.request.schema.json', response: 'retrieval.hybrid.response.schema.json' },
};

class AiServiceError extends Error {
  // reason: not_configured | invalid_request | payload_too_large | breaker_open | timeout | unreachable | rejected | bad_response | unauthorized
  /**
   * @param {string} reason
   * @param {string | undefined} message
   */
  constructor(reason, message, { status } = {}) {
    super(message);
    this.name = 'AiServiceError';
    this.reason = reason;
    this.status = status;
  }
}

const isSafeId = (/** @type {string} */ id) => typeof id === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(id);
const schemaCache = new Map();
/**
 * @param {string} file
 */
function loadSchema(file) {
  if (!schemaCache.has(file)) schemaCache.set(file, JSON.parse(fs.readFileSync(path.join(CONTRACTS_DIR, file), 'utf8')));
  return schemaCache.get(file);
}

/**
 * @param {crypto.KeyLike} secret
 * @param {string} method
 * @param {any} requestPath
 * @param {string | NodeJS.ArrayBufferView<ArrayBufferLike>} body
 */
function sign(secret, method, requestPath, body, timestamp = Math.floor(Date.now() / 1000)) {
  const digest = crypto.createHash('sha256').update(body).digest('hex');
  const mac = crypto.createHmac('sha256', secret).update(`${timestamp}.${method.toUpperCase()}.${requestPath}.${digest}`).digest('hex');
  return `v1.${timestamp}.${mac}`;
}

/**
 * @param {{ config?: any, fetchImpl?: any, breaker: any, now?: any, log?: any }} param0
 */
function createServiceClient({ config = env.aiService, fetchImpl = (/** @type {any} */ ...a) => fetch(...a), breaker, now = () => Date.now(), log = makeLogger() } = {}) {
  const theBreaker = breaker || new CircuitBreaker({ threshold: config.breakerThreshold, cooldownMs: config.breakerCooldownMs, now });
  const enabled = () => Boolean(config.url && config.secret);
  const sendCalls = new Map();
  const sendFor = (/** @type {any} */ timeoutMs) => {
    if (!sendCalls.has(timeoutMs)) {
      /**
       * @param {{ signal: any }} param2
       */
      sendCalls.set(timeoutMs, resilient(async (/** @type {any} */ url, /** @type {any} */ init, { signal } = {}) => {
        let res;
        try {
          res = await fetchImpl(url, { ...init, signal });
        } catch (err) {
          const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
          throw new AiServiceError(timedOut ? 'timeout' : 'unreachable', timedOut ? `AI service timed out after ${timeoutMs} ms` : 'AI service is unreachable');
        }
        if (res.status === 401) throw new AiServiceError('unauthorized', 'AI service rejected the credentials', { status: 401 });
        if (res.status >= 500) throw new AiServiceError('unreachable', `AI service answered ${res.status}`, { status: res.status });
        return res;
      }, {
        timeoutMs,
        retries: 0,
        baseMs: 100,
        maxMs: 1000,
        breaker: theBreaker,
        bulkhead: config.bulkhead || 8,
        shouldRetry: (/** @type {{ reason: string; }} */ err) => err instanceof TimeoutError || err instanceof AiServiceError && ['timeout', 'unreachable'].includes(err.reason),
        isFailure: (/** @type {{ reason: string; }} */ err) => !(err instanceof AiServiceError) || ['timeout', 'unreachable', 'unauthorized', 'bad_response'].includes(err.reason),
      }));
    }
    return sendCalls.get(timeoutMs);
  };

  // Call one capability. Resolves to the validated response body or throws AiServiceError.
  /**
   * @param {string | number} capability
   * @param {any} payload
   * @param {{ requestId?: any, check: any, timeoutMs: any }} param2
   */
  async function invoke(capability, payload, { requestId = currentRequestId(), check, timeoutMs: timeoutOverride } = {}) {
    const spec = CAPABILITIES[capability];
    if (!spec) throw new Error(`unknown AI service capability: ${capability}`); // a programming error, not a runtime degradation
    if (!enabled()) throw new AiServiceError('not_configured', 'AI service URL or secret is not set');

    // A request that breaks the contract is OUR bug (or data the contract does not allow): the capability must still work, so it
    // degrades to the JavaScript path like any other failure, and the metric and the log make the bug visible.
    const requestErrors = validate(loadSchema(spec.request), payload);
    if (requestErrors.length) throw new AiServiceError('invalid_request', `invalid ${capability} request: ${requestErrors.slice(0, 5).map((/** @type {{ path: any; message: any; }} */ e) => `${e.path} ${e.message}`).join('; ')}`);

    const body = JSON.stringify(payload);
    if (Buffer.byteLength(body) > config.maxPayloadBytes) throw new AiServiceError('payload_too_large', `request is larger than ${config.maxPayloadBytes} bytes`);

    const asked = timeoutOverride || (spec.timeoutKey && config[spec.timeoutKey]) || config.timeoutMs;
    // C1: the deadline caps every single-shot call; an agent run is bounded by its own budget instead.
    const timeoutMs = spec.ownBudget || !config.deadlineMs ? asked : Math.min(asked, config.deadlineMs);
    const started = now();
    const finish = (/** @type {string} */ outcome) => {
      metrics.observeAiService({ capability, outcome, latencyMs: now() - started });
    };

    let res;
    try {
      res = await sendFor(timeoutMs)(`${config.url}${spec.path}`, {
        method: 'POST',
        body,
        headers: {
          'Content-Type': 'application/json',
          'X-Service-Auth': sign(config.secret, 'POST', spec.path, body),
          'X-Deadline-Ms': String(Math.ceil(timeoutMs)), // the service stops starting provider attempts once this has passed
          ...(isSafeId(requestId) ? { 'X-Request-Id': requestId } : {}), // forwarded only if it is a plain token (it came from a client header)
        },
      });
    } catch (err) {
      if (err instanceof CircuitOpenError) {
        finish('breaker_open');
        throw new AiServiceError('breaker_open', 'AI service circuit breaker is open');
      }
      if (err instanceof TimeoutError) {
        finish('timeout', { failure: true });
        throw new AiServiceError('timeout', `AI service timed out after ${timeoutMs} ms`);
      }
      if (err instanceof AiServiceError) {
        finish(err.reason === 'unauthorized' ? 'unauthorized' : 'unreachable', { failure: true });
        throw err;
      }
      finish('unreachable', { failure: true });
      throw new AiServiceError('unreachable', 'AI service is unreachable');
    }
    if (res.status >= 400) {
      // 413/422: the service is healthy and refused this input. Not an outage; do not trip the breaker.
      finish('rejected');
      throw new AiServiceError('rejected', `AI service refused the request (${res.status})`, { status: res.status });
    }

    let json;
    try {
      json = await res.json();
    } catch {
      finish('bad_response', { failure: true });
      theBreaker.recordFailure();
      throw new AiServiceError('bad_response', 'AI service returned a body that is not JSON');
    }
    const problems = validate(loadSchema(spec.response), json);
    if (problems.length) {
      finish('bad_response', { failure: true });
      theBreaker.recordFailure();
      throw new AiServiceError('bad_response', `AI service response broke the ${capability} contract: ${problems.map((/** @type {{ path: any; message: any; }} */ p) => `${p.path} ${p.message}`).join('; ')}`);
    }
    try {
      check?.(json); // a caller's own consistency check on a schema-valid response (for example "the same set of jobs came back")
    } catch (err) {
      finish('bad_response', { failure: true });
      theBreaker.recordFailure();
      throw err instanceof AiServiceError ? err : new AiServiceError('bad_response', 'AI service response failed a consistency check');
    }
    finish('success');
    return json;
  }

  // Run a capability on the service when its flag is on; on any service failure use `fallback` (the JavaScript
  // implementation) or, with none, answer 503. `source` tells the caller, a test or a metric which path served.
  // `payload` may be a function, so the (possibly large) wire form is only built when the flag is on.
  /**
   * @param {any} capability
   * @param {{ enabled: any, payload: any, requestId: any, fallback: any, check: any }} param1
   */
  async function run(capability, { enabled: flag, payload, requestId, fallback, check }) {
    if (!flag) return { source: 'local', result: await fallback() };
    try {
      return { source: 'service', result: await invoke(capability, typeof payload === 'function' ? payload() : payload, { requestId, check }) };
    } catch (err) {
      if (!(err instanceof AiServiceError)) throw err;
      log.warn('ai_service_degraded', { requestId, capability, reason: err.reason, status: err.status });
      if (fallback) {
        metrics.observeAiServiceDegraded({ capability, reason: err.reason, mode: 'fallback' });
        return { source: 'fallback', result: await fallback() };
      }
      metrics.observeAiServiceDegraded({ capability, reason: err.reason, mode: 'unavailable' });
      throw new ApiError(503, 'AI_SERVICE_UNAVAILABLE', 'This feature needs the AI service, which is temporarily unavailable. Try again shortly.');
    }
  }

  return { invoke, run, breaker: theBreaker, enabled, sign: (/** @type {any} */ m, /** @type {any} */ p, /** @type {any} */ b, /** @type {number | undefined} */ t) => sign(config.secret, m, p, b, t) };
}

/**
 * @type {{ breaker: any; invoke?: (capability: any, payload: any, { requestId, check, timeoutMs: timeoutOverride }?: { requestId?: any; }) => Promise<any>; run?: (capability: any, { enabled: flag, payload, requestId, fallback, check }: { enabled: any; payload: any; requestId: any; fallback: any; check: any; }) => Promise<{ source: string; result: any; }>; enabled?: () => boolean; sign?: (m: any, p: any, b: any, t: any) => string; }}
 */
let shared;
const getClient = () => (shared ||= createServiceClient());
const getBreakerState = () => (shared ? shared.breaker.snapshot().state : null);

module.exports = { createServiceClient, getClient, getBreakerState, AiServiceError, CAPABILITIES, sign };
