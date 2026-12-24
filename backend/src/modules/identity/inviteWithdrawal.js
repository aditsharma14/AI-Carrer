const mongoose = require('mongoose');
const env = require('../../config/env');
const auditService = require('../audit/audit.service');
const membershipRepository = require('./membership.repository');
const orgInviteRepository = require('./orgInvite.repository');

// WHEN SOMEONE LOSES org:manage THEIR PENDING INVITATIONS GO WITH IT (ADR 0040, 0041).
// "Loses" is a demotion, a removal, or the deletion of the account; there is no suspend path in the application. Both kinds are withdrawn:
// the signup links (an OrgInvite becomes `cancelled`) and the invited memberships (deleted). An invitation another administrator has since
// re-sent was written again with that administrator as its sender, so it is not found here and stays. This runs inside the transaction that
// takes the permission away, under the organization lock, so a person acting on an invitation at that moment either committed first or is refused.
// It writes the database only (the transaction may run again); the caller audits `invite.withdrawn` after the commit.

/** @typedef {{ count: number, roles: Record<string, number> }} Withdrawn */

/**
 * @param {{ orgId: any, role: string }[]} rows
 * @returns {Withdrawn}
 */
function summarize(rows) {
  /** @type {Record<string, number>} */
  const roles = {};
  for (const row of rows) roles[row.role] = (roles[row.role] || 0) + 1;
  return { count: rows.length, roles };
}

/**
 * @param {any} orgId one organization, or null for every organization
 * @param {any} userId the person who sent them
 * @param {import('mongoose').ClientSession} session
 * @returns {Promise<{ rows: { orgId: any, role: string }[], total: Withdrawn }>}
 */
async function withdraw(orgId, userId, session) {
  const now = new Date();
  const links = await orgInviteRepository.withdrawBy(orgId, userId, now, { session });
  const members = await membershipRepository.withdrawInvitedBy(orgId, userId, new Date(now.getTime() - env.invites.ttlMs), { session });
  const rows = [...links, ...members];
  return { rows, total: summarize(rows) };
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {import('mongoose').ClientSession} session
 * @returns {Promise<Withdrawn>}
 */
async function withdrawInOrganization(orgId, userId, session) {
  return (await withdraw(orgId, userId, session)).total;
}

/**
 * @param {any} userId
 * @param {import('mongoose').ClientSession} session
 * @param {any[]} erasedOrgIds organizations that are being deleted with the person: nothing is reported for them
 * @returns {Promise<Map<string, Withdrawn>>} what was withdrawn, by organization id
 */
async function withdrawEverywhere(userId, session, erasedOrgIds) {
  const { rows } = await withdraw(null, userId, session);
  const gone = new Set(erasedOrgIds.map(String));
  const byOrg = new Map();
  for (const orgId of new Set(rows.map((r) => String(r.orgId)))) if (!gone.has(orgId)) byOrg.set(orgId, summarize(rows.filter((r) => String(r.orgId) === orgId)));
  return byOrg;
}

// After the commit of an account deletion: one invite.withdrawn per organization that stays, by the pseudonym that replaced the person.
/**
 * @param {Map<string, Withdrawn>} withdrawn
 * @param {string} pseudonym
 */
async function auditWithdrawn(withdrawn, pseudonym) {
  const actor = new mongoose.Types.ObjectId(pseudonym);
  for (const [orgId, { count, roles }] of withdrawn) await auditService.record(orgId, actor, 'invite.withdrawn', { targetType: 'User', targetId: actor, metadata: { count, roles } });
}

module.exports = { withdrawInOrganization, withdrawEverywhere, auditWithdrawn };
