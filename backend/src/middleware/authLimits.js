const jwt = require('jsonwebtoken');
const { ipKeyGenerator } = require('express-rate-limit');
const ApiError = require('../lib/ApiError');
const { whenAnswered, whenGone, isGone } = require('../lib/atAnswer');
const { CLIENT_GONE_STATUS } = ApiError;
const env = require('../config/env');
const rateLimitTier = require('./rateLimit.middleware');
const validate = require('./validate.middleware');

// The limit on /auth/refresh. A refresh is routine (every access token lives 15 minutes), so it must not share a counter with
// sign-in: with one shared counter, 25 people behind one office address used up the allowance and the next correct password got 429.
//   - a token whose signature verifies is counted against its own session, so a person reloading in a loop stops only themselves;
//   - a missing or invalid token has no owner, so it is counted per address, at a ceiling high enough for an office.
// Only the signature is checked here (no database): the route itself still decides whether the session is alive.
/**
 * @param {import('express').Request} req
 * @returns {string | null} the session id named by a validly signed refresh token
 */
function sessionOf(req) {
  const token = req.cookies?.refreshToken;
  if (!token || typeof token !== 'string') return null;
  try {
    const payload = jwt.verify(token, env.jwt.refreshSecret ?? '', { algorithms: ['HS256'] });
    return typeof payload === 'object' && typeof payload.sid === 'string' ? payload.sid : null;
  } catch {
    return null;
  }
}

function refreshLimit() {
  const bySession = rateLimitTier('refresh', { keyGenerator: (/** @type {import('express').Request} */ req) => `sid:${sessionOf(req)}` });
  const byAddress = rateLimitTier('refreshIp');
  /** @type {import('express').RequestHandler & { rateTier?: string, rateTiers?: string[] }} */
  const limit = (req, res, next) => (sessionOf(req) ? bySession(req, res, next) : byAddress(req, res, next));
  limit.rateTier = 'refresh'; // read by test/routePolicy.test.js and test/publicRouteLimits.test.js
  limit.rateTiers = ['refresh', 'refreshIp'];
  return limit;
}

// A limit on FAILURES. express-rate-limit counts a request when it arrives and takes it back when it ends well, so people still being
// answered were counted as failures: 100 valid links at once left 40 of them with 429 for 15 minutes. These limits count when the answer is
// known, and only a finished failure counts:
//   - on arrival the count of FINISHED failures is read (not added to): at the limit the request is 429 with Retry-After for the rest of the window;
//   - a separate cap on requests being answered at the same time for one address is 503 BUSY with Retry-After 2, and frees itself when the answer ends;
//   - when the answer ends, a failure adds one. A client that disconnects before the answer is counted as a failure: otherwise a flood that
//     hangs up at once would never be counted.
// The most a burst of WRONG requests gets answered: the limit, plus the requests in flight when the limit was reached (at most IN_FLIGHT_MAX).
// The in-flight count lives in this process, so with several API instances the cap is per instance; the failure count is shared (Redis).
const IN_FLIGHT_MAX = 200; // above the largest honest burst measured: 140 correct sign-ins at once (test/integration/publicRouteParallel.test.js)
const BUSY_RETRY_SECONDS = 2;
// How long a request waits for the counter before it is let through unchecked (Redis slow or stuck). A choice, not a measurement: a request
// should not wait longer for a limit than for the sign-in itself (the hash line holds a request about 3 s at worst, see passwordHash.js).
const STORE_WAIT_MS = 1000;

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
const withinMs = (promise, ms) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the rate limit store did not answer in time')), ms);
    promise.then(
      (value) => (clearTimeout(timer), resolve(value)),
      (error) => (clearTimeout(timer), reject(error)),
    );
  });
const is401 = (/** @type {import('express').Response} */ res) => res.statusCode === 401;
const isFailure = (/** @type {import('express').Response} */ res) => res.statusCode >= 400 && res.statusCode < 500 && res.statusCode !== 429 && res.statusCode !== CLIENT_GONE_STATUS; // a client that left is not a failure

// The same two operations as RedisRateLimitStore, for one process (tests and a single instance without Redis).
class MemoryCounter {
  /** @param {number} windowMs */
  constructor(windowMs) {
    this.windowMs = windowMs;
    /** @type {Map<string, { totalHits: number, resetTime: Date }>} */
    this.counts = new Map();
  }

  /** @param {string} key */
  async get(key) {
    const found = this.counts.get(key);
    return found && found.resetTime.getTime() > Date.now() ? found : undefined;
  }

  /** @param {string} key */
  async increment(key) {
    const found = await this.get(key);
    const next = { totalHits: (found?.totalHits ?? 0) + 1, resetTime: found?.resetTime ?? new Date(Date.now() + this.windowMs) };
    this.counts.set(key, next);
    return next;
  }
}

// Every in-flight map of every failure limit in this process, so a test (and a metric) can say how many places are held right now.
/** @type {Set<Map<string, number>>} */
const inFlightMaps = new Set();
const inFlightNow = () => [...inFlightMaps].reduce((sum, map) => sum + [...map.values()].reduce((a, b) => a + b, 0), 0);

/**
 * @param {string} tier
 * @param {(res: import('express').Response) => boolean} counts
 * @param {number} [inFlightMax]
 * @param {number} [storeWaitMs]
 * @param {{ get: (key: string) => Promise<{ totalHits: number, resetTime?: Date } | undefined>, increment: (key: string) => Promise<unknown> }} [ownStore] for tests: a counter that is slow or broken
 */
function failureLimit(tier, counts, inFlightMax = IN_FLIGHT_MAX, storeWaitMs = STORE_WAIT_MS, ownStore) {
  const { windowMs, limit } = rateLimitTier.tierOf(tier);
  const redisStore = rateLimitTier.buildStore(tier);
  redisStore?.init({ windowMs });
  const store = ownStore || redisStore || new MemoryCounter(windowMs);
  /** @type {Map<string, number>} */
  const inFlight = new Map();
  inFlightMaps.add(inFlight);
  /** @type {import('express').RequestHandler & { rateTier?: string, held?: () => number }} */
  const handler = async (req, res, next) => {
    const key = ipKeyGenerator(req.ip || '');
    // The place is taken now, before the first await, and given back exactly once: when the answer is written, when the client leaves,
    // or when this middleware refuses. Whichever comes first.
    const running = inFlight.get(key) ?? 0;
    if (running >= inFlightMax) return next(ApiError.busy(BUSY_RETRY_SECONDS));
    inFlight.set(key, running + 1);
    let held = true;
    const release = () => {
      if (!held) return;
      held = false;
      const left = (inFlight.get(key) ?? 1) - 1;
      if (left > 0) inFlight.set(key, left);
      else inFlight.delete(key);
    };
    // Counted on the answer the request really gets (a failure adds one), also after the client has left. A client that leaves counts
    // nothing by itself: see ADR 0045.
    whenAnswered(res, (answer) => {
      release();
      if (counts(answer)) Promise.resolve(store.increment(key)).catch(() => {});
    });
    whenGone(res, release);
    /** @type {{ totalHits: number, resetTime?: Date } | undefined} */
    let seen;
    try {
      seen = await withinMs(store.get(key), storeWaitMs);
    } catch {
      // the store failing or being slow must not stop people: fail open, like the other limits
    }
    if (isGone(res)) return undefined; // nobody is waiting: no work, nothing counted, the place is already back
    if (seen && seen.totalHits >= limit) {
      const seconds = Math.max(1, Math.ceil(((seen.resetTime?.getTime() ?? Date.now()) - Date.now()) / 1000));
      res.set('Retry-After', String(seconds));
      return next(ApiError.tooManyRequests('Too many requests, please slow down.'));
    }
    return next();
  };
  handler.held = () => [...inFlight.values()].reduce((a, b) => a + b, 0); // places held right now (tests, metrics)
  handler.rateTier = tier; // read by test/routePolicy.test.js
  return handler;
}

// Every attempt counts, except one the server answered "busy" (503): it did nothing, and the browser sends it again by itself
// (frontend/src/shared/api/busyRetry.js), so counting it would spend the allowance of the people who waited longest.
/**
 * @param {string} tier
 */
const countsEveryAttemptButBusy = (tier) => rateLimitTier(tier, { skipSuccessfulRequests: true, requestWasSuccessful: (_req, res) => res.statusCode === 503 });

/**
 * @param {string} tier
 */
const countsWrongPassword = (tier) => failureLimit(tier, is401); // 401 (login)
/**
 * @param {string} tier
 */
const countsFailure = (tier) => failureLimit(tier, isFailure); // a refusal of the request itself: 4xx other than 429 (a bad link, an address already taken)

// validate(), and when the request is refused as malformed, the 'malformed' limit of the address: the 100th malformed request is still 400,
// the next is 429. A request that is well formed never meets this counter, so garbage cannot stop a correct password.
/**
 * @param {Parameters<typeof validate>[0]} schema
 */
function validateCountingMalformed(schema) {
  const check = validate(schema);
  const limit = rateLimitTier('malformed');
  /** @type {import('express').RequestHandler & { rateTier?: string, requestSchema?: unknown }} */
  const handler = (req, res, next) => check(req, res, (error) => (error ? limit(req, res, (/** @type {unknown} */ stopped) => next(stopped || error)) : next()));
  handler.rateTier = 'malformed';
  handler.requestSchema = /** @type {{ requestSchema?: unknown }} */ (check).requestSchema; // read by the OpenAPI builder and the request-validation tests
  return handler;
}

module.exports = { inFlightNow, countsEveryAttemptButBusy, failureLimit, IN_FLIGHT_MAX, refreshLimit, sessionOf, countsWrongPassword, countsFailure, validateCountingMalformed };
