const jwt = require('jsonwebtoken');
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

// A limit that counts only the answers that say so: every other answer is taken back out of the count when the response is sent.
//   countsWrongPassword   401 (login)
//   countsFailure         a refusal of the request itself: 4xx other than 429 (a bad link, an address already taken)
// The request is still stopped (429) once the count passes the limit; a stopped request is not a failure and is not counted again.
const is401 = (/** @type {import('express').Response} */ res) => res.statusCode === 401;
const isFailure = (/** @type {import('express').Response} */ res) => res.statusCode >= 400 && res.statusCode < 500 && res.statusCode !== 429;

/**
 * @param {string} tier
 */
const countsWrongPassword = (tier) => rateLimitTier(tier, { skipSuccessfulRequests: true, requestWasSuccessful: (_req, res) => !is401(res) });
/**
 * @param {string} tier
 */
const countsFailure = (tier) => rateLimitTier(tier, { skipSuccessfulRequests: true, requestWasSuccessful: (_req, res) => !isFailure(res) });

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

module.exports = { refreshLimit, sessionOf, countsWrongPassword, countsFailure, validateCountingMalformed };
