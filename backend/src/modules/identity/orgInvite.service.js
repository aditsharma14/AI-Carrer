const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../../config/env');
const logger = require('../../config/logger');
const ApiError = require('../../lib/ApiError');
const { errorMessage } = require('../../lib/errorMessage');
const userRepository = require('./user.repository');
const organizationRepository = require('./organization.repository');
const membershipRepository = require('./membership.repository');
const membershipCache = require('./membershipCache');
const orgInviteRepository = require('./orgInvite.repository');
const auditService = require('../audit/audit.service');
const transaction = require('../../lib/transaction');
const { asManager } = require('./orgManage');
const { sendInviteEmail, sendSignupInviteEmail } = require('./inviteEmail');

// Invitations to join an organization (ADR 0037). Two kinds, one answer for whoever sends them:
//   - the address has an account: an `invited` Membership. The person lists it, accepts or declines it; only accepting makes it `active`.
//   - the address has none: an OrgInvite and a single-use signup link <inviteId>.<secret>, of which only sha256(secret) is stored.
const SECRET_BYTES = 32;
const SECRET_LENGTH = 43; // base64url of 32 bytes
const INVALID_LINK = 'This invitation link is invalid or has expired.';
const invalidLink = () => new ApiError(400, 'INVALID_TOKEN', INVALID_LINK);
const sha256 = (/** @type {string} */ secret) => crypto.createHash('sha256').update(secret).digest('hex');
const cutoff = () => new Date(Date.now() - env.invites.ttlMs);

/**
 * @param {any} orgId
 * @param {any} invitedByUserId
 * @param {{ email: string, role: string }} param2
 */
async function invite(orgId, invitedByUserId, { email: rawEmail, role }) {
  const email = rawEmail.trim().toLowerCase();
  const invitee = await userRepository.findByEmail(email);
  const secret = crypto.randomBytes(SECRET_BYTES).toString('base64url');

  // The writes run under the organization lock with the inviter's own membership checked inside it: an administrator who is demoted or
  // removed at the same moment cannot invite anybody (in particular not a new administrator). It may run again, so it only writes.
  const made = await asManager(orgId, invitedByUserId, async (session) => {
    if (invitee) {
      // Already in (active or suspended): there is nothing to invite them to, and the answer must not say so.
      const existing = await membershipRepository.findByOrgAndUser(orgId, invitee._id, { session });
      if (existing && existing.status !== 'invited') return null;
      const membership = await membershipRepository.upsertInvited(orgId, invitee._id, { role, invitedBy: invitedByUserId }, { session });
      return membership ? { targetType: 'Membership', targetId: membership._id, token: null } : null;
    }
    const row = await orgInviteRepository.replacePending(orgId, { email, role, invitedBy: invitedByUserId, tokenHash: sha256(secret), expiresAt: new Date(Date.now() + env.invites.ttlMs) }, { session });
    if (!row) return null; // cannot happen: the upsert returns the row it wrote
    return { targetType: 'OrgInvite', targetId: row._id, token: `${row._id}.${secret}` };
  });
  if (!made) return;
  const { targetType, targetId, token } = made;

  await auditService.record(orgId, invitedByUserId, 'member.invited', { targetType, targetId, metadata: { email, role } });

  // The invitation exists now. Nothing about the email may turn a successful invite into an error, including these lookups.
  try {
    const [org, inviter] = await Promise.all([organizationRepository.findById(orgId), userRepository.findById(invitedByUserId)]);
    const details = { to: email, inviterName: inviter?.name, orgName: org?.name, role };
    if (token) await sendSignupInviteEmail({ ...details, token });
    else await sendInviteEmail(details);
  } catch (err) {
    logger.error('invite email skipped', { orgId: String(orgId), error: errorMessage(err) });
  }
}

// What an administrator sees: address, role and times, the same fields for both kinds, so the list does not say who has an account.
/**
 * @param {any} orgId
 */
async function listPending(orgId) {
  const [invited, links] = await Promise.all([membershipRepository.listInvited(orgId, cutoff()), orgInviteRepository.listPending(orgId, new Date())]);
  const items = [
    ...invited.map((/** @type {any} */ m) => ({ id: String(m._id), email: m.userId?.email ?? '', role: m.role, invitedById: m.invitedBy ? String(m.invitedBy) : null, invitedAt: m.updatedAt, expiresAt: new Date(new Date(m.updatedAt).getTime() + env.invites.ttlMs) })),
    ...links.map((/** @type {any} */ l) => ({ id: String(l._id), email: l.email, role: l.role, invitedById: l.invitedBy ? String(l.invitedBy) : null, invitedAt: l.updatedAt, expiresAt: l.expiresAt })),
  ];
  return items.sort((a, b) => new Date(b.invitedAt).getTime() - new Date(a.invitedAt).getTime());
}

/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} inviteId
 */
async function cancel(orgId, actorUserId, inviteId) {
  const cancelled = await asManager(orgId, actorUserId, async (session) => {
    const membership = await membershipRepository.cancelInvited(orgId, inviteId, { session });
    const row = membership ? null : await orgInviteRepository.cancel(orgId, inviteId, { session });
    return membership ? 'Membership' : row ? 'OrgInvite' : null;
  });
  if (!cancelled) throw ApiError.notFound('Invitation');
  await auditService.record(orgId, actorUserId, 'invite.cancelled', { targetType: cancelled, targetId: inviteId });
}

// ---- the invited person's side ---------------------------------------------------------------------------------------

// An invitation is shown to, and answered by, an address that has been verified: until then anybody could have typed it. A person who signed
// up without the link and then verified the address is handed the invitations that were sent to it before they had an account (ADR 0042).
/**
 * @param {any} userId
 * @returns {Promise<boolean>} whether this person's address is verified (and so their invitations are theirs to see)
 */
async function verifiedAddress(userId) {
  const user = await userRepository.findById(userId);
  return Boolean(user?.emailVerifiedAt);
}

/**
 * @param {{ _id: any, email: string }} user a person whose address has just been verified
 */
async function handOverPending(user) {
  const rows = await orgInviteRepository.listPendingForEmail(String(user.email).toLowerCase(), new Date());
  for (const row of rows) {
    const created = await transaction.run(async (session) => {
      await organizationRepository.lockMembership(row.orgId, { session }); // the same lock as a demotion: the invitation is read again under it
      const spent = await orgInviteRepository.markHandedOver(row._id, new Date(), { session });
      if (!spent) return null; // another request handed it over first
      const existing = await membershipRepository.findByOrgAndUser(row.orgId, user._id, { session });
      if (existing) return null; // already in (or already invited): nothing to add
      return membershipRepository.upsertInvited(row.orgId, user._id, { role: row.role, invitedBy: row.invitedBy }, { session });
    });
    // Audited only when an invited membership was really created, after the commit. The entry names the role, never the address or the link.
    if (created) await auditService.record(row.orgId, user._id, 'invite.handed_over', { targetType: 'Membership', targetId: created._id, metadata: { role: row.role } });
  }
}

/**
 * @param {any} userId
 */
async function listMine(userId) {
  const user = await userRepository.findById(userId);
  if (!user?.emailVerifiedAt) return { items: [] };
  await handOverPending(user); // also here, so a hand-over that failed when the address was verified happens the next time they look
  const rows = await membershipRepository.listInvitedForUser(userId, cutoff());
  const inviterIds = [...new Set(rows.map((/** @type {any} */ m) => String(m.invitedBy)).filter((id) => id && id !== 'null'))];
  const inviters = inviterIds.length ? await userRepository.findNamesByIds(inviterIds) : [];
  const nameOf = new Map(inviters.map((u) => [String(u._id), u.name]));
  return {
    items: rows.map((/** @type {any} */ m) => ({
      id: String(m._id),
      orgName: m.orgId?.name ?? '',
      role: m.role,
      invitedBy: nameOf.get(String(m.invitedBy)) ?? null,
      invitedAt: m.updatedAt,
      expiresAt: new Date(new Date(m.updatedAt).getTime() + env.invites.ttlMs),
    })),
  };
}

// Someone else's invitation, an expired one, an answered one and one that never existed all look the same: not found.
/**
 * @param {any} userId
 * @param {any} membershipId
 */
async function accept(userId, membershipId) {
  if (!(await verifiedAddress(userId))) throw ApiError.notFound('Invitation');
  // The organization's lock is taken and the invitation read again inside the transaction: an acceptance at the moment its sender is
  // demoted either commits first or finds the invitation gone (inviteWithdrawal.js).
  const found = await membershipRepository.findInvitedForUser(userId, membershipId, cutoff());
  if (!found) throw ApiError.notFound('Invitation');
  const membership = await membershipCache.clearAfter(() =>
    transaction.run(async (session) => {
      await organizationRepository.lockMembership(found.orgId, { session });
      const accepted = await membershipRepository.acceptInvited(userId, membershipId, cutoff(), { session });
      // The organization just joined is the one to open next time: written with the acceptance, so one never happens without the other.
      if (accepted) await userRepository.updateById(userId, { lastOrgId: accepted.orgId }, { session });
      return accepted;
    })
  );
  if (!membership) throw ApiError.notFound('Invitation');
  await auditService.record(membership.orgId, userId, 'invite.accepted', { targetType: 'Membership', targetId: membership._id, metadata: { role: membership.role } });
  return { orgId: String(membership.orgId), role: membership.role };
}

/**
 * @param {any} userId
 * @param {any} membershipId
 */
async function decline(userId, membershipId) {
  if (!(await verifiedAddress(userId))) throw ApiError.notFound('Invitation');
  const membership = await membershipRepository.declineInvited(userId, membershipId);
  if (!membership) throw ApiError.notFound('Invitation');
  await auditService.record(membership.orgId, userId, 'invite.declined', { targetType: 'Membership', targetId: membership._id });
}

// ---- signing up with a link --------------------------------------------------------------------------------------------

// Splits and checks the shape only. null for anything that is not <24 hex>.<43 base64url>.
/**
 * @param {any} token
 */
function parse(token) {
  if (typeof token !== 'string' || token.length > 200) return null;
  const dot = token.indexOf('.');
  if (dot < 1) return null;
  const inviteId = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!mongoose.isValidObjectId(inviteId) || String(new mongoose.Types.ObjectId(inviteId)) !== inviteId) return null;
  if (secret.length !== SECRET_LENGTH || !/^[A-Za-z0-9_-]+$/.test(secret)) return null;
  return { inviteId, tokenHash: sha256(secret) };
}

// The invitation a signup link names, if it is usable for THIS address. Every way of not being usable (malformed, unknown, used,
// cancelled, expired, for another address) throws the same error, so the link cannot be probed. Nothing is spent here.
/**
 * @param {any} token
 * @param {string} email
 */
async function resolveForSignup(token, email) {
  const parsed = parse(token);
  if (!parsed) throw invalidLink();
  const row = await orgInviteRepository.findUsableByToken(parsed.inviteId, parsed.tokenHash, new Date());
  if (!row || row.email !== email.trim().toLowerCase()) throw invalidLink();
  return { ...parsed, orgId: row.orgId, role: row.role, invitedBy: row.invitedBy };
}

// What a signup link was sent for, so the sign-up page can show the address and the organization instead of asking for them again (P2-13).
// The same refusal as resolveForSignup for every unusable link; nothing is spent. Anyone holding the link learns this, and they are the
// person it was emailed to.
/**
 * @param {any} token
 */
async function previewForSignup(token) {
  const parsed = parse(token);
  if (!parsed) throw invalidLink();
  const row = await orgInviteRepository.findUsableByToken(parsed.inviteId, parsed.tokenHash, new Date());
  if (!row) throw invalidLink();
  const org = await organizationRepository.findById(row.orgId);
  if (!org) throw invalidLink();
  return { email: row.email, orgName: org.name, role: row.role };
}

// Inside the sign-up transaction: spends the link and makes the new person an active member. If another request spent it first, this
// throws and the whole sign-up (the account included) rolls back.
/**
 * @param {{ inviteId: string, tokenHash: string, orgId: any, role: any, invitedBy: any }} resolved
 * @param {any} userId
 * @param {{ session?: any }} options
 */
async function joinInTransaction(resolved, userId, { session } = {}) {
  await organizationRepository.lockMembership(resolved.orgId, { session }); // the same lock as a demotion; the link is spent under it, so a sender demoted first has withdrawn it
  const spent = await orgInviteRepository.consume(resolved.inviteId, resolved.tokenHash, new Date(), { session });
  if (!spent) throw invalidLink();
  await membershipRepository.create({ orgId: resolved.orgId, userId, role: resolved.role, status: 'active', invitedBy: resolved.invitedBy }, { session });
}

module.exports = { handOverPending, invite, listPending, cancel, listMine, accept, decline, resolveForSignup, previewForSignup, joinInTransaction, parse };
