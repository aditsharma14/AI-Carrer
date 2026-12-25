const jwt = require('jsonwebtoken');
const env = require('../config/env');
const rateLimitTier = require('./rateLimit.middleware');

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
  /** @type {import('express').RequestHandler & { rateTier?: string }} */
  const limit = (req, res, next) => (sessionOf(req) ? bySession(req, res, next) : byAddress(req, res, next));
  limit.rateTier = 'auth'; // read by test/routePolicy.test.js
  return limit;
}

module.exports = { refreshLimit, sessionOf };
