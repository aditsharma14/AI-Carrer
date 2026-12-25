const ApiError = require('../lib/ApiError');
const { setTenant } = require('../lib/requestContext');
const membershipRepository = require('../modules/identity/membership.repository');
const membershipCache = require('../modules/identity/membershipCache');
const rateLimitTier = require('./rateLimit.middleware');

// Second pass of the general limit: now that the caller and their organization are known the
// bucket is tenant + user, not an IP address that a whole office shares.
const callerLimiter = rateLimitTier('general');

// Must run after authenticate() (needs req.user) and before every other
// middleware/controller below it (everything downstream assumes req.tenant
// exists). A user can belong to multiple orgs (a recruiter contracting for
// two companies, a seeker who's also an interviewer elsewhere) — the
// X-Org-Id header lets the client say which one this request is for.
// findActiveByUserId() populates `orgId` (name, plan), so on a membership it is a
// whole Organization document, not an id. String() of that document prints its
// fields, which is not an id and fails every tenant-scoped query with a CastError.
// A populated document and a bare ObjectId both expose the id as `_id`.
/** @typedef {{ _id: import('mongoose').Types.ObjectId, role: string, orgId: import('mongoose').Types.ObjectId | { _id: import('mongoose').Types.ObjectId } }} ActiveMembership */
function orgIdOf(/** @type {ActiveMembership} */ membership) {
  return String(membership.orgId?._id ?? membership.orgId);
}

// Which organization a request is for:
//   - X-Org-Id given: that one, and the user must be an active member of it;
//   - no header and exactly one membership: that one;
//   - no header and several memberships: refused with 400, because guessing would let a
//     multi-organization user act in an organization they did not mean. (The web app
//     always sends the header; see frontend shared/api/axiosClient.js.)
function resolveTenant() {
  const middleware = async function (/** @type {import('./requestTypes').AppRequest} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) {
    try {
      if (!req.user) return next(ApiError.unauthorized('Not signed in')); // authenticate() runs first, so this is never the case on a route; it states what this function needs
      const userId = req.user.id;
      const requestedOrgId = req.headers['x-org-id'];

      /** @type {ActiveMembership[]} */
      const memberships = await membershipCache.getOrLoad(userId, () => membershipRepository.findActiveByUserId(userId));
      if (memberships.length === 0) {
        return next(ApiError.forbidden('User has no active organization membership'));
      }

      let membership;
      if (requestedOrgId) {
        membership = memberships.find((/** @type {ActiveMembership} */ m) => orgIdOf(m) === String(requestedOrgId));
        if (!membership) return next(ApiError.forbidden('User is not a member of the requested organization'));
      } else if (memberships.length === 1) {
        membership = memberships[0];
      } else {
        return next(ApiError.badRequest('This account belongs to several organizations: send an X-Org-Id header saying which one this request is for'));
      }

      req.tenant = { id: orgIdOf(membership), role: membership.role, membershipId: String(membership._id) };
      setTenant(req.tenant.id);
      callerLimiter(req, res, next);
    } catch (err) {
      next(err);
    }
  };
  middleware.isTenantResolver = true; // read by test/routePolicy.test.js
  return middleware;
}

module.exports = resolveTenant;
