// One small set of resilience primitives (S6), so a new outbound call does not need its own half-written timeout and retry code.
// The AI provider breaker (ai/client/circuitBreaker.js) is reused as is; this file adds what was missing around it.
//
//   withTimeout(fn, ms)       the call gets an AbortSignal and is abandoned after ms (TimeoutError). The timer is always cleared.
//   retry(fn, opts)           exponential backoff with FULL jitter (a random wait in [0, min(maxMs, baseMs * 2^n)]), a bounded number of
//                             attempts, and shouldRetry(err) so a 4xx is never retried.
//   bulkhead(max)             at most max calls at once; the next one fails at once with BulkheadFullError instead of queueing.
//   resilient(fn, opts)       bulkhead -> breaker -> retry(timeout(fn)). The breaker sees the FINAL outcome of a call, not each attempt,
//                             so a retried blip does not open it.
// Rule of thumb printed here because it is the usual mistake: do not retry at two layers. A BullMQ job that is already retried by the
// queue should use retries: 0 here, otherwise attempts multiply (3 x 3 = 9 calls to a service that is already struggling).
const { CircuitBreaker } = require('../ai/client/circuitBreaker');

class TimeoutError extends Error {
  /**
   * @param {any} ms
   */
  constructor(ms) {
    super(`timed out after ${ms} ms`);
    this.name = 'TimeoutError';
    this.code = 'ETIMEDOUT';
  }
}
class CircuitOpenError extends Error {
  constructor() {
    super('circuit open: the dependency is failing, the call was not attempted');
    this.name = 'CircuitOpenError';
    this.code = 'ECIRCUITOPEN';
  }
}
class BulkheadFullError extends Error {
  /**
   * @param {any} max
   */
  constructor(max) {
    super(`bulkhead full: ${max} calls already running`);
    this.name = 'BulkheadFullError';
    this.code = 'EBULKHEADFULL';
  }
}

/**
 * @param {{ (signal: any): any; (arg0: AbortSignal): any; }} fn
 * @param {number | undefined} ms
 */
async function withTimeout(fn, ms) {
  const controller = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(ms));
    }, ms);
  });
  try {
    return await Promise.race([fn(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

const realSleep = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * @param {(n: number) => Promise<any>} fn
 * @param {{ attempts?: number, baseMs?: number, maxMs?: number, shouldRetry?: (err: any) => boolean, sleep?: (ms: number) => Promise<any>, random?: () => number }} [opts]
 */
async function retry(fn, { attempts = 3, baseMs = 100, maxMs = 5000, shouldRetry = (/** @type {any} */ _err) => true, sleep = realSleep, random = Math.random } = {}) {
  let last;
  for (let n = 0; n < attempts; n++) {
    try {
      return await fn(n);
    } catch (err) {
      last = err;
      if (n === attempts - 1 || !shouldRetry(err)) break;
      await sleep(Math.floor(random() * Math.min(maxMs, baseMs * 2 ** n)));
    }
  }
  throw last;
}

/**
 * @param {number} max
 */
function bulkhead(max) {
  let running = 0;
  return {
    get running() {
      return running;
    },
    /**
     * @param {{ (): Promise<any>; (): any; }} fn
     */
    async run(fn) {
      if (running >= max) throw new BulkheadFullError(max);
      running += 1;
      try {
        return await fn();
      } finally {
        running -= 1;
      }
    },
  };
}

// opts: { timeoutMs, retries (extra attempts, default 0), baseMs, maxMs, shouldRetry, breaker (CircuitBreaker or options), bulkhead (max),
//         isFailure(err) -> does this error count against the breaker (default: all), sleep, random }
/**
 * @param {(...args: any[]) => any} fn
 * @param {{ timeoutMs?: number, retries?: number, baseMs?: number, maxMs?: number, shouldRetry?: (err: any) => boolean, isFailure?: (err: any) => boolean, sleep?: any, random?: any, breaker?: any, bulkhead?: number }} [opts]
 */
function resilient(fn, opts = {}) {
  const { timeoutMs = 5000, retries = 0, baseMs, maxMs, shouldRetry, isFailure = () => true, sleep, random } = opts;
  const breaker = opts.breaker instanceof CircuitBreaker ? opts.breaker : opts.breaker === false ? null : new CircuitBreaker(opts.breaker || {});
  const gate = opts.bulkhead ? bulkhead(opts.bulkhead) : null;

  const attempt = async (/** @type {any[]} */ ...args) => {
    if (breaker && !breaker.canRequest()) throw new CircuitOpenError();
    try {
      const value = await retry((/** @type {any} */ n) => withTimeout((/** @type {any} */ signal) => fn(...args, { signal, attempt: n }), timeoutMs), { attempts: retries + 1, baseMs, maxMs, shouldRetry, sleep, random });
      breaker?.recordSuccess();
      return value;
    } catch (err) {
      if (!isFailure(err)) breaker?.recordSuccess(); // the dependency answered; the request was just refused (a 4xx)
      else breaker?.recordFailure();
      throw err;
    }
  };
  const call = /** @type {((...args: any[]) => Promise<any>) & { breaker?: any, bulkhead?: any }} */ (gate ? (/** @type {any} */ ...args) => gate.run(() => attempt(...args)) : attempt);
  call.breaker = breaker;
  call.bulkhead = gate;
  return call;
}

module.exports = { withTimeout, retry, bulkhead, resilient, TimeoutError, CircuitOpenError, BulkheadFullError };
