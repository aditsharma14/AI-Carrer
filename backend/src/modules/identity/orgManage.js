const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const { roleHasCapability } = require('../../middleware/rbac.middleware');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
const membershipCache = require('./membershipCache');

// THE ACTOR IS CHECKED UNDER THE SAME LOCK AS THE CHANGE (ADR 0040, 0041).
// requirePermission() reads the caller's role before the request starts. An administrator who is being demoted or removed at that very moment
// has passed it, and their request would then run after the demotion committed. So every write that needs 'org:manage' runs in one transaction
// that first takes the organization's lock (the same one removal and role changes take), then loads the ACTOR's membership and refuses unless it
// is active and its role still holds the capability (the permission table, not a role name). Of two requests at once the second runs again
// after the first has committed, and so sees the first one's result. Nothing is written when the check fails.
/**
 * @template T
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {(session: import('mongoose').ClientSession) => Promise<T>} work database writes only, with the session it is given (it may run again)
 * @param {{ changesActiveMemberships?: boolean }} [options] true for a role change or a removal: the membership cache is then cleared once the transaction has ended, whatever its outcome (ADR 0041)
 * @returns {Promise<T>}
 */
function asManager(orgId, actorUserId, work, { changesActiveMemberships = false } = {}) {
  const run = () =>
    transaction.run(async (session) => {
      await organizationRepository.lockMembership(orgId, { session });
      const actor = await membershipRepository.findByOrgAndUser(orgId, actorUserId, { session });
      if (!actor || actor.status !== 'active' || !roleHasCapability(actor.role, 'org:manage')) {
        throw ApiError.forbidden('You no longer have permission to manage this organization');
      }
      return work(session);
    });
  return changesActiveMemberships ? membershipCache.clearAfter(run) : run();
}

module.exports = { asManager };
