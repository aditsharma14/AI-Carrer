const ApiError = require('../lib/ApiError');
const membershipRepository = require('../modules/identity/membership.repository');

// Must run after authenticate() (needs req.user) and before every other
// middleware/controller below it (everything downstream assumes req.tenant
// exists). A user can belong to multiple orgs (a recruiter contracting for
// two companies, a seeker who's also an interviewer elsewhere) — the
// X-Org-Id header lets the client say which one this request is for.
// findActiveByUserId() populates `orgId` (name, plan), so on a membership it is a
// whole Organization document, not an id. String() of that document prints its
// fields, which is not an id and fails every tenant-scoped query with a CastError.
// A populated document and a bare ObjectId both expose the id as `_id`.
function orgIdOf(membership) {
  return String(membership.orgId?._id ?? membership.orgId);
}

module.exports = function resolveTenant() {
  return async function (req, res, next) {
    try {
      const requestedOrgId = req.headers['x-org-id'];

      const memberships = await membershipRepository.findActiveByUserId(req.user.id);
      if (memberships.length === 0) {
        return next(ApiError.forbidden('User has no active organization membership'));
      }

      const membership = requestedOrgId
        ? memberships.find((m) => orgIdOf(m) === String(requestedOrgId))
        : memberships[0];

      if (!membership) {
        return next(ApiError.forbidden('User is not a member of the requested organization'));
      }

      req.tenant = { id: orgIdOf(membership), role: membership.role, membershipId: String(membership._id) };
      next();
    } catch (err) {
      next(err);
    }
  };
};
