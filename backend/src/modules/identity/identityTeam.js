const ApiError = require('../../lib/ApiError');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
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
  await membershipRepository.deleteById(membershipId, orgId);
  await auditService.record(orgId, actorUserId, 'member.removed', { targetType: 'Membership', targetId: membershipId });
}

module.exports = { getOrgSettings, listMembers, listMyMemberships, removeMember, updateOrgSettings };
