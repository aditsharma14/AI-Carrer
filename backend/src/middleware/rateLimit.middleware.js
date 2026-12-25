const rateLimit = require('express-rate-limit');
const ApiError = require('../lib/ApiError');
const { ipKeyGenerator } = require('express-rate-limit');
const env = require('../config/env');
const RedisRateLimitStore = require('./redisRateLimitStore');

// Keyed by tenant+user once auth/tenant have run, not just IP — a 50-person
// org behind one office NAT shouldn't share a bucket with unrelated traffic,
// and one bad actor inside a big org shouldn't hide behind the org's overall
// budget. AI-route limits double as cost control, not just abuse prevention:
// every request in that tier is a billed LLM call.
//
// The IP fallback (anonymous requests — login/signup, before req.user
// exists) MUST go through express-rate-limit's own ipKeyGenerator, not raw
// req.ip: a raw IPv6 address has a huge number of equivalent representations,
// so comparing it as a plain string lets an attacker bypass the limit just by
// varying the address format. ipKeyGenerator normalizes that.
/**
 * @param {any} req
 */
function keyGenerator(req) {
  if (req.tenant) return `org:${req.tenant.id}:user:${req.user.id}`;
  if (req.user) return `user:${req.user.id}`;
  return ipKeyGenerator(req.ip);
}

// Four tiers. Two passes cover ordinary traffic, because the limiter in app.js runs BEFORE
// authentication and so can only know an IP address:
//   ip      first pass, every request, keyed by IP. A ceiling set high enough that an office
//           behind one NAT does not hit it; it exists to stop one address flooding the API.
//           3000 a minute (it was 600): 100 people on one campus address use the app at about 6 requests a minute each, which is
//           600, and a page load makes several calls; 3000 is 50 a second from one address.
//   general second pass, run once the caller is known (at the end of resolveTenant(), and on
//           the few authenticated routes that have no tenant): keyed by tenant + user.
//   auth    brute-force defence on login/signup/refresh.
//   aiHeavy cost control on AI-calling routes.
// The sign-in routes each have their own counter, so one cannot use up another's allowance. RATE_LIMIT_AUTH_MAX, when set, raises all
// of them (CI, drills and local runs that sign in a lot); a limit's own variable wins over it.
const AUTH_WINDOW = 15 * 60 * 1000;
/**
 * @param {string} own
 * @param {number} fallback
 */
const authLimit = (own, fallback) => Number(process.env[own]) || Number(process.env.RATE_LIMIT_AUTH_MAX) || fallback;

/** @type {Record<string, { windowMs: number, limit: number }>} */
const TIERS = {
  auth: { windowMs: AUTH_WINDOW, limit: Number(process.env.RATE_LIMIT_AUTH_MAX) || 20 },
  // Counts only wrong passwords (answered 401), per address; every other answer (a malformed request, a refusal, 'busy', a correct password) is
  // taken back out of the count. The ceiling is high enough for an office behind one address; the limits that stop guessing at ONE account
  // are in modules/identity/signInGuard.js.
  login: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_LOGIN_MAX', 100) },
  // Sign-up: a class of 100 signs up from one address in one sitting, so every attempt counts at 200 (twice that class); what stops abuse is
  // the second counter, which counts only the attempts that FAILED (address taken, refused) at 60, the per-email limits, and the hash line.
  signup: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_SIGNUP_MAX', 200) },
  signupFailed: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_SIGNUP_FAILED_MAX', 60) },
  // Requests refused as malformed (400) on login and sign-up, per address. It is asked only after validation has failed, so it never
  // stands in front of a request that is well formed.
  malformed: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_MALFORMED_MAX', 100) },
  // forgot-password answers 202 for every address, so it cannot tell a real request from a made-up one and counts them all.
  forgot: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_FORGOT_MAX', 150) },
  // Links from an email (reset, verify, confirm a new address, an invitation): one counter each, counting only the links that FAILED. A
  // valid link is single-use and unguessable; an office opening 100 of them is not an attack and must not use up anything.
  resetLink: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_LINK_MAX', 60) },
  verifyLink: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_LINK_MAX', 60) },
  emailChangeLink: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_LINK_MAX', 60) },
  invitationLink: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_LINK_MAX', 60) },
  // The public demo's two routes (only when DEMO_MODE is on): a visitor opens the list, then one sign-in.
  demo: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_DEMO_MAX', 300) },
  // Per session, once the token's signature is verified: a person reloading does not count against anyone else.
  refresh: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_REFRESH_MAX', 30) },
  // Per address, for a refresh whose token is missing or does not verify (nobody to key it to).
  refreshIp: { windowMs: AUTH_WINDOW, limit: authLimit('RATE_LIMIT_REFRESH_IP_MAX', 300) },
  aiHeavy: { windowMs: 60 * 1000, limit: Number(process.env.RATE_LIMIT_AI_MAX) || 10 },
  general: { windowMs: 60 * 1000, limit: Number(process.env.RATE_LIMIT_GENERAL_MAX) || 120 },
  ip: { windowMs: 60 * 1000, limit: Number(process.env.RATE_LIMIT_IP_MAX) || 3000 },
};

// Counters live in Redis (shared by every API instance) unless RATE_LIMIT_STORE=memory.
// The Redis client is looked up on first use, so building a limiter opens no connection.
/**
 * @param {any} tierName
 */
function buildStore(tierName) {
  if (env.rateLimit.store !== 'redis') return undefined; // express-rate-limit's in-process default
  return new RedisRateLimitStore({ client: () => require('../config/redis').cacheConnection, prefix: `rl:${tierName}:` });
}

// overrides: { store, limit } - for tests, which need a small limit or a specific store.
/**
 * @param {string} tierName
 * @param {{ store?: object, limit?: number, keyGenerator?: (req: import('express').Request) => string, skipSuccessfulRequests?: boolean, requestWasSuccessful?: (req: import('express').Request, res: import('express').Response) => boolean }} [overrides]
 */
function rateLimitTier(tierName, overrides = {}) {
  const name = /** @type {any} */ (TIERS)[tierName] ? tierName : 'general';
  const tier = /** @type {any} */ (TIERS)[name];
  const limiter = /** @type {any} */ (rateLimit)({
    windowMs: tier.windowMs,
    limit: overrides.limit ?? tier.limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: overrides.keyGenerator || keyGenerator,
    skipSuccessfulRequests: Boolean(overrides.skipSuccessfulRequests),
    ...(overrides.requestWasSuccessful ? { requestWasSuccessful: overrides.requestWasSuccessful } : {}),
    store: overrides.store || buildStore(name),
    // through the error funnel (middleware/error.middleware.js), so the body has the one error shape with a requestId
    handler: (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => next(ApiError.tooManyRequests('Too many requests, please slow down.')),
  });
  limiter.rateTier = name; // read by test/routePolicy.test.js
  return limiter;
}

/**
 * @param {string} name
 * @returns {{ windowMs: number, limit: number }}
 */
rateLimitTier.tierOf = (name) => {
  const { windowMs, limit } = TIERS[name];
  return { windowMs, limit };
};
rateLimitTier.buildStore = buildStore;
module.exports = rateLimitTier;
/** @type {any} */ (module.exports).TIERS = TIERS;
