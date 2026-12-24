const OrgInvite = require('./orgInvite.model');

module.exports = {
  // Puts the (single) pending invitation for this address in place: a new one, or the existing one with a new secret, role and
  // expiry. One atomic upsert, so two invites at once end as one row.
  /**
   * @param {any} orgId
   * @param {{ email: string, role: string, invitedBy: any, tokenHash: string, expiresAt: Date }} invite
   * @param {{ session?: any }} options
   */
  async replacePending(orgId, { email, role, invitedBy, tokenHash, expiresAt }, { session } = {}) {
    try {
      return await OrgInvite.findOneAndUpdate(
        { orgId, email, status: 'pending' },
        { $set: { role, invitedBy, tokenHash, expiresAt, decidedAt: null } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, session }
      );
    } catch (err) {
      // Lost the race to create it: the other request's row is the pending one; take it over.
      if (/** @type {any} */ (err).code !== 11000) throw err;
      return OrgInvite.findOneAndUpdate({ orgId, email, status: 'pending' }, { $set: { role, invitedBy, tokenHash, expiresAt } }, { returnDocument: 'after', session });
    }
  },

  /**
   * @param {any} orgId
   * @param {Date} now
   */
  listPending(orgId, now) {
    return OrgInvite.find({ orgId, status: 'pending', expiresAt: { $gt: now } }).sort({ createdAt: -1 }).lean();
  },

  // Cancels one pending invitation of this organization. Null when it is not pending here (used, cancelled, unknown, or another org's).
  /**
   * @param {any} orgId
   * @param {any} inviteId
   * @param {{ session?: any }} options
   */
  cancel(orgId, inviteId, { session } = {}) {
    return OrgInvite.findOneAndUpdate({ _id: inviteId, orgId, status: 'pending' }, { $set: { status: 'cancelled', decidedAt: new Date() } }, { returnDocument: 'after', session });
  },

  // Withdraws the pending signup links a person sent (in one organization, or in every one when orgId is null): pending -> cancelled.
  // Returns what was withdrawn ({ orgId, role }), so the caller can count and audit it. Runs inside the caller's transaction.
  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {Date} now
   * @param {{ session?: any }} options
   * @returns {Promise<{ orgId: any, role: string }[]>}
   */
  async withdrawBy(orgId, userId, now, { session } = {}) {
    const scope = orgId ? { orgId } : {};
    const options = { session, ...(orgId ? {} : { allowCrossTenant: true }) };
    const rows = await OrgInvite.find({ ...scope, invitedBy: userId, status: 'pending', expiresAt: { $gt: now } }, 'orgId role', options).lean();
    if (rows.length) await OrgInvite.updateMany({ ...scope, _id: { $in: rows.map((r) => r._id) }, status: 'pending' }, { $set: { status: 'cancelled', decidedAt: now } }, options);
    return rows.map((r) => ({ orgId: r.orgId, role: r.role }));
  },

  // The pending invitation a signup link names, found WITHOUT knowing the organization: the person holding the link has no
  // session yet. The id and the hash of the secret must both match, so a guess finds nothing. Cross-tenant on purpose, narrow.
  /**
   * @param {any} inviteId
   * @param {string} tokenHash
   * @param {Date} now
   */
  findUsableByToken(inviteId, tokenHash, now) {
    return OrgInvite.findOne({ _id: inviteId, tokenHash, status: 'pending', expiresAt: { $gt: now } }, null, { allowCrossTenant: true });
  },

  // The pending, unexpired invitations addressed to this (verified) address, in every organization. Cross-tenant on purpose and narrow:
  // keyed by the caller's own verified address.
  /**
   * @param {string} email
   * @param {Date} now
   */
  listPendingForEmail(email, now) {
    return OrgInvite.find({ email, status: 'pending', expiresAt: { $gt: now } }, null, { allowCrossTenant: true }).lean();
  },

  // pending -> handed_over, once: of two requests that hand over the same invitation exactly one gets the row.
  /**
   * @param {any} inviteId
   * @param {Date} now
   * @param {{ session?: any }} options
   */
  markHandedOver(inviteId, now, { session } = {}) {
    return OrgInvite.findOneAndUpdate({ _id: inviteId, status: 'pending' }, { $set: { status: 'handed_over', decidedAt: now } }, { returnDocument: 'after', session, allowCrossTenant: true });
  },

  // Spends the invitation: one compare-and-set, so of two sign-ups with the same link exactly one gets the row.
  /**
   * @param {any} inviteId
   * @param {string} tokenHash
   * @param {Date} now
   * @param {{ session?: any }} options
   */
  consume(inviteId, tokenHash, now, { session } = {}) {
    return OrgInvite.findOneAndUpdate(
      { _id: inviteId, tokenHash, status: 'pending', expiresAt: { $gt: now } },
      { $set: { status: 'accepted', decidedAt: now } },
      { returnDocument: 'after', session, allowCrossTenant: true }
    );
  },
};
