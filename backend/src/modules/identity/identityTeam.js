const ApiError = require('../../lib/ApiError');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
const { asManager } = require('./orgManage');
const { withdrawInOrganization } = require('./inviteWithdrawal');
const { roleHasCapability } = require('../../middleware/rbac.middleware');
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
  const organization = await asManager(orgId, actorUserId, (session) => organizationRepository.updateById(orgId, updates, { session }));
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
  const removed = await asManager(orgId, actorUserId, async (session) => {
    const membership = await membershipRepository.findInOrg(orgId, membershipId, { session });
    if (!membership) return null; // not in this organization (or already gone): nothing to remove, and nothing to report
    if (membership.role === 'org_admin' && membership.status === 'active' && (await membershipRepository.countOtherActiveAdmins(orgId, membership._id, { session })) === 0) {
      throw new ApiError(409, 'LAST_ADMIN', 'This is the only active administrator. Make someone else an administrator first.');
    }
    await membershipRepository.deleteById(membershipId, orgId, { session });
    // The person is gone, so what they sent goes with them, in the same transaction (inviteWithdrawal.js).
    return { withdrawn: await withdrawInOrganization(orgId, membership.userId, session) };
  }, { changesActiveMemberships: true });
  if (!removed) return;
  await auditService.record(orgId, actorUserId, 'member.removed', { targetType: 'Membership', targetId: membershipId });
  await recordWithdrawn(orgId, actorUserId, membershipId, removed.withdrawn);
}

// invite.withdrawn: the roles and a count, never an address or a link. Written after the commit, and only when something was withdrawn.
/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} membershipId
 * @param {{ count: number, roles: Record<string, number> }} withdrawn
 */
async function recordWithdrawn(orgId, actorUserId, membershipId, withdrawn) {
  if (!withdrawn.count) return;
  await auditService.record(orgId, actorUserId, 'invite.withdrawn', { targetType: 'Membership', targetId: membershipId, metadata: { count: withdrawn.count, roles: withdrawn.roles } });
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
  const result = await asManager(orgId, actorUserId, async (session) => {
    const membership = await membershipRepository.findInOrg(orgId, membershipId, { session });
    if (!membership || membership.status === 'invited') throw ApiError.notFound('Member');
    if (expectedRole && membership.role !== expectedRole) {
      throw new ApiError(409, 'STALE_EDIT', `This member's role was changed after you opened the page: it was '${expectedRole}', it is now '${membership.role}'.`, { current: { membershipId: String(membership._id), role: membership.role, status: membership.status } });
    }
    if (membership.role === role) return { membership, from: role, withdrawn: { count: 0, roles: {} } };
    if (membership.role === 'org_admin' && membership.status === 'active' && (await membershipRepository.countOtherActiveAdmins(orgId, membership._id, { session })) === 0) {
      throw new ApiError(409, 'LAST_ADMIN', 'This is the only active administrator, so the role cannot be changed. Make someone else an administrator first.');
    }
    const updated = await membershipRepository.setRole(orgId, membershipId, role, { session });
    if (!updated) throw ApiError.notFound('Member');
    // Losing org:manage ends the invitations they sent, in this same transaction (inviteWithdrawal.js).
    const loses = membership.status === 'active' && roleHasCapability(membership.role, 'org:manage') && !roleHasCapability(role, 'org:manage');
    return { membership: updated, from: membership.role, withdrawn: loses ? await withdrawInOrganization(orgId, membership.userId, session) : { count: 0, roles: {} } };
  }, { changesActiveMemberships: true });
  if (result.from !== role) {
    await auditService.record(orgId, actorUserId, 'member.role_changed', { targetType: 'Membership', targetId: membershipId, metadata: { from: result.from, to: role } });
  }
  await recordWithdrawn(orgId, actorUserId, membershipId, result.withdrawn);
  const user = await userRepository.findById(result.membership.userId);
  return { membershipId: String(result.membership._id), id: String(result.membership.userId), name: user?.name, email: user?.email, role: result.membership.role, status: result.membership.status };
}

module.exports = { changeMemberRole, getOrgSettings, listMembers, listMyMemberships, removeMember, updateOrgSettings };
