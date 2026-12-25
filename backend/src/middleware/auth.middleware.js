const jwt = require('jsonwebtoken');
const ApiError = require('../lib/ApiError');
const env = require('../config/env');
const sessionRepository = require('../modules/identity/session.repository');
const sessionCache = require('../modules/identity/sessionCache');

// Answers "who is this?" — and only that. Figuring out "which org's data
// should this request see" is a separate concern (tenant.middleware.js),
// because one user can belong to more than one organization.
/**
 * @param {import('./requestTypes').AppRequest} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function authenticate(req, res, next) {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return next(ApiError.unauthorized('Missing or malformed Authorization header'));
  }

  let payload;
  try {
    // Pin the algorithm: never let the token's own header choose how it is verified.
    const verified = jwt.verify(token, env.jwt.accessSecret ?? '', { algorithms: ['HS256'] });
    if (typeof verified === 'string') return next(ApiError.unauthorized('Invalid or expired access token')); // a signed string, not a token this app issues
    payload = verified;
  } catch {
    return next(ApiError.unauthorized('Invalid or expired access token'));
  }

  try {
    // The token must name a session that is still active, so logging out, "log out
    // everywhere" and a password change cut off access tokens already issued,
    // not only future refreshes. A token without a session id predates sessions: refused.
    if (!payload.sid || !payload.sub) return next(ApiError.unauthorized('Invalid or expired access token'));
    if (!sessionCache.isKnownActive(payload.sid)) {
      const session = await sessionRepository.findById(payload.sid);
      if (!session || session.revokedAt || String(session.userId) !== String(payload.sub)) {
        return next(ApiError.unauthorized('This session has ended; please sign in again'));
      }
      sessionCache.markActive(payload.sid);
    }
    req.user = { id: payload.sub, sessionId: payload.sid };
    next();
  } catch (err) {
    next(err);
  }
}

authenticate.isAuthenticate = true; // read by test/routePolicy.test.js

module.exports = authenticate;
