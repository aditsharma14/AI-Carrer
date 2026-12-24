const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
const membershipCache = require('./membershipCache');
const userRepository = require('./user.repository');
const auditService = require('../audit/audit.service');

// ---- organization -----------------------------------------------------------

/**
 * @param {any} userId
 */
async function listMyMemberships(userId) {
  const memberships = await membershipRepository.findActiveByUserId(userId);
  return memberships.map((m) => ({
    orgId: String(m.orgId._id),
    orgName: /** @type {any} */ (m.orgId).name,
    role: m.role,
  }));
}

/**
 * @param {any} orgId
 */
async function getOrgSettings(orgId) {
  const organization = await organizationRepository.findById(orgId);
  if (!organization) throw ApiError.notFound('Organization');
  return organization;
}

/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} updates
 */
async function updateOrgSettings(orgId, actorUserId, updates) {
  const organization = await organizationRepository.updateById(orgId, updates);
  await auditService.record(orgId, actorUserId, 'org.settings_updated', { targetType: 'Organization', targetId: orgId, metadata: updates });
  return organization;
}

// ---- team -------------------------------------------------------------------

/**
 * @param {any} orgId
 */
async function listMembers(orgId) {
  const memberships = await membershipRepository.listByOrg(orgId);
  return memberships.map((m) => ({
    membershipId: String(m._id),
    id: String(m.userId._id),
    name: /** @type {any} */ (m.userId).name,
    email: /** @type {any} */ (m.userId).email,
    role: m.role,
    status: m.status,
  }));
}

/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} membershipId
 */
async function removeMember(orgId, actorUserId, membershipId) {
  // One transaction that first writes the organization's revision: two removals at once conflict there, the second runs again after
  // the first has committed, and then counts the administrators that are really left (ADR 0040).
  const removed = await membershipCache.clearAfter(() => transaction.run(async (session) => {
    await organizationRepository.lockMembership(orgId, { session });
    const membership = await membershipRepository.findInOrg(orgId, membershipId, { session });
    if (!membership) return false; // not in this organization (or already gone): nothing to remove, and nothing to report
    if (membership.role === 'org_admin' && membership.status === 'active' && (await membershipRepository.countOtherActiveAdmins(orgId, membership._id, { session })) === 0) {
      throw new ApiError(409, 'LAST_ADMIN', 'This is the only active administrator. Make someone else an administrator first.');
    }
    await membershipRepository.deleteById(membershipId, orgId, { session });
    return true;
  }));
  if (!removed) return;
  await auditService.record(orgId, actorUserId, 'member.removed', { targetType: 'Membership', targetId: membershipId });
}

// The same lock as removal (ADR 0041): a demotion and a removal, or two demotions, at once conflict on the organization's revision, and the
// second runs again and counts the administrators that are really left.
/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} membershipId
 * @param {string} role
 * @param {string} [expectedRole] the role the caller saw; a different current role changes nothing (409 STALE_EDIT)
 */
async function changeMemberRole(orgId, actorUserId, membershipId, role, expectedRole) {
  const result = await membershipCache.clearAfter(() => transaction.run(async (session) => {
    await organizationRepository.lockMembership(orgId, { session });
    const membership = await membershipRepository.findInOrg(orgId, membershipId, { session });
    if (!membership || membership.status === 'invited') throw ApiError.notFound('Member');
    if (expectedRole && membership.role !== expectedRole) {
      throw new ApiError(409, 'STALE_EDIT', `This member's role was changed after you opened the page: it was '${expectedRole}', it is now '${membership.role}'.`, { current: { membershipId: String(membership._id), role: membership.role, status: membership.status } });
    }
    if (membership.role === role) return { membership, from: role };
    if (membership.role === 'org_admin' && membership.status === 'active' && (await membershipRepository.countOtherActiveAdmins(orgId, membership._id, { session })) === 0) {
      throw new ApiError(409, 'LAST_ADMIN', 'This is the only active administrator, so the role cannot be changed. Make someone else an administrator first.');
    }
    const updated = await membershipRepository.setRole(orgId, membershipId, role, { session });
    return { membership: updated, from: membership.role };
  }));
  if (result.from !== role) {
    await auditService.record(orgId, actorUserId, 'member.role_changed', { targetType: 'Membership', targetId: membershipId, metadata: { from: result.from, to: role } });
  }
  const user = await userRepository.findById(result.membership.userId);
  return { membershipId: String(result.membership._id), id: String(result.membership.userId), name: user?.name, email: user?.email, role: result.membership.role, status: result.membership.status };
}

module.exports = { changeMemberRole, getOrgSettings, listMembers, listMyMemberships, removeMember, updateOrgSettings };
