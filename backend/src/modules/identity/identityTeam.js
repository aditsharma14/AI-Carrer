const { errorMessage } = require('../../lib/errorMessage');
const logger = require('../../config/logger');
const ApiError = require('../../lib/ApiError');
const userRepository = require('./user.repository');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
const auditService = require('../audit/audit.service');
const { sendInviteEmail } = require('./inviteEmail');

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
 * @param {any} invitedByUserId
 * @param {{ email: any, role: any }} param2
 */
async function inviteMember(orgId, invitedByUserId, { email, role }) {
  const invitee = await userRepository.findByEmail(email);
  // Scope limit, called out deliberately: an invite only takes effect for someone who
  // already has an account. For an address with no account the answer is the SAME as for one
  // that has (AUTH-02), so the invite form cannot be used to find out who is registered;
  // nothing is created and nothing is sent. Inviting someone with NO account (a signup link
  // carrying a single-use token) is still to do.
  if (!invitee) return;

  const existingMembership = await membershipRepository.findByOrgAndUser(orgId, invitee._id);
  if (existingMembership) throw ApiError.conflict('This person is already a member of this organization');

  const membership = await membershipRepository.create({
    orgId,
    userId: invitee._id,
    role,
    status: 'invited',
    invitedBy: invitedByUserId,
  });

  await auditService.record(orgId, invitedByUserId, 'member.invited', { targetType: 'Membership', targetId: membership._id, metadata: { email, role } });

  // The membership exists now. Nothing about the notification email may turn a
  // successful invite into an error, including these two lookups.
  try {
    const [org, inviter] = await Promise.all([organizationRepository.findById(orgId), userRepository.findById(invitedByUserId)]);
    await sendInviteEmail({ to: email, inviterName: inviter?.name, orgName: org?.name, role });
  } catch (err) {
    logger.error('invite email skipped', { orgId: String(orgId), error: errorMessage(err) });
  }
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

module.exports = { getOrgSettings, inviteMember, listMembers, listMyMemberships, removeMember, updateOrgSettings };
