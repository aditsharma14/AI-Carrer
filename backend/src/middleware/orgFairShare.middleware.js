const rateLimit = require('express-rate-limit');
const rateLimitTier = require('./rateLimit.middleware');
const { whenAnswered, whenGone, isGone } = require('../lib/atAnswer');
const ApiError = require('../lib/ApiError');

// Noisy-neighbour control for the AI routes (S1). The per-user tiers give one organization (users x 10 AI calls a minute) of budget,
// so a big or misbehaving tenant could take most of the shared model capacity. Two limits are applied per ORGANIZATION on top:
//   - a window quota: at most ORG_AI_PER_MIN AI requests a minute across all of the org's users (429 ORG_QUOTA_EXCEEDED, Retry-After);
//   - a bulkhead: at most ORG_AI_MAX_INFLIGHT requests being served at the same time for the org (429 ORG_BUSY, Retry-After: 1), so
//     slow model calls of one tenant cannot occupy every worker slot. The slot is released when the response ends or the client goes away.
// The window counter is shared through Redis like the other tiers; the in-flight count is per API process (a bulkhead protects THIS
// process's slots), so the cluster-wide ceiling is ORG_AI_MAX_INFLIGHT x instances.
const num = (/** @type {string | undefined} */ v, /** @type {number} */ d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const inFlight = new Map();

/**
 * @param {{ perMinute?: any, maxInFlight?: any, store?: any }} param0
 */
function orgFairShare({ perMinute = num(process.env.ORG_AI_PER_MIN, 60), maxInFlight = num(process.env.ORG_AI_MAX_INFLIGHT, 8), store } = {}) {
  const windowQuota = /** @type {any} */ (rateLimit)({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (/** @type {any} */ req) => `org:${req.tenant?.id ?? 'none'}`,
    store: store || rateLimitTier.buildStore('orgAi'),
    skip: (/** @type {any} */ req) => !req.tenant, // not an organization request: the per-user tiers already apply
    // through the error funnel, so the body has the one error shape (code, message, details, requestId)
    handler: (/** @type {any} */ req, /** @type {any} */ res, /** @type {import('express').NextFunction} */ next) => next(new ApiError(429, 'ORG_QUOTA_EXCEEDED', 'Your organization has used its AI request budget for this minute.')),
  });

  return function orgFairShareMiddleware(/** @type {any} */ req, /** @type {any} */ res, /** @type {import('express').NextFunction} */ next) {
    windowQuota(req, res, (/** @type {any} */ err) => {
      if (err) return next(err);
      if (res.headersSent) return undefined;
      if (isGone(res)) return undefined; // left while the quota was being counted: 'close' has fired, nothing would ever give a place back
      const org = req.tenant?.id;
      if (!org) return next();
      const n = inFlight.get(org) || 0;
      if (n >= maxInFlight) {
        res.set('Retry-After', '1');
        return next(new ApiError(429, 'ORG_BUSY', 'Your organization has too many AI requests running at once. Try again in a moment.'));
      }
      inFlight.set(org, n + 1);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        const left = (inFlight.get(org) || 1) - 1;
        if (left <= 0) inFlight.delete(org);
        else inFlight.set(org, left);
      };
      whenAnswered(res, release);
      whenGone(res, release);
      return next();
    });
  };
}

module.exports = { orgFairShare, inFlightCount: (/** @type {any} */ org) => inFlight.get(org) || 0 };
