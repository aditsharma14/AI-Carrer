const Membership = require('./membership.model');

// This repository does not touch membershipCache. A write here may be inside a caller's transaction, and clearing before the commit
// lets a request re-cache the old row (ADR 0041). Every caller that writes a membership wraps its whole write in membershipCache.clearAfter().

module.exports = {
  /**
   * @param {{ orgId?: import("mongoose").ObjectIdQueryTypeCasting | undefined; userId?: import("mongoose").ObjectIdQueryTypeCasting | undefined; role?: RegExp | "org_admin" | "recruiter" | "hiring_manager" | "interviewer" | "seeker" | undefined; status?: RegExp | "active" | "invited" | "suspended" | undefined; invitedBy?: import("mongoose").ObjectIdQueryTypeCasting | null | undefined; createdAt?: import("mongoose").DateQueryTypeCasting | undefined; updatedAt?: import("mongoose").DateQueryTypeCasting | undefined; _id?: import("mongoose").ObjectIdQueryTypeCasting | undefined; }} data
   * @param {{ session?: import('mongoose').ClientSession }} param1
   */
  async create(data, { session } = {}) {
    const [membership] = await Membership.create([data], { session });
    return membership;
  },

  // The one legitimately cross-tenant query in the app: a user's own
  // memberships, by definition, span every org they belong to. We satisfy
  // the tenantScope plugin explicitly via `allowCrossTenant` rather than
  // weakening the plugin for everyone else.
  /**
   * @param {any} userId
   */
  findActiveByUserId(userId) {
    // Oldest first, so the order never depends on how MongoDB happens to return rows.
    return Membership.find({ userId, status: 'active' }, null, { allowCrossTenant: true })
      .sort({ createdAt: 1, _id: 1 })
      .populate('orgId', 'name plan');
  },

  // Every membership of this person in any organization and any status (account export and deletion).
  // Cross-tenant on purpose, like findActiveByUserId: the filter is the person's own userId.
  /**
   * @param {any} orgId
   * @param {import("mongoose").Types.ObjectId} userId
   * @param {{ session?: any }} options
   */
  findByOrgAndUser(orgId, userId, { session } = {}) {
    return Membership.findOne({ orgId, userId }, null, { session });
  },

  // Only a person who belongs to the organization now: an invitation not yet accepted is not a membership.
  /**
   * @param {any} orgId
   * @param {any} userId
   */
  findActiveByOrgAndUser(orgId, userId) {
    return Membership.findOne({ orgId, userId, status: 'active' });
  },

  // Members of the organization, not the people still only invited (those are read with listInvited).
  /**
   * @param {any} orgId
   */
  listByOrg(orgId) {
    return Membership.find({ orgId, status: { $ne: 'invited' } }).populate('userId', 'name email').sort({ createdAt: -1 });
  },

  // ---- invitations to an existing account (ADR 0037) ----------------------------------------------------------------------
  // An invitation is a membership with status 'invited'. It counts from `updatedAt`, which only an invite (or a re-invite) sets while
  // the row is invited, and it is usable only while `updatedAt` is newer than `cutoff`.

  // Puts an invited membership in place: new, or the existing invited one with a new role, inviter and clock.
  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ role: any, invitedBy: any }} invite
   * @param {{ session?: any }} options
   */
  async upsertInvited(orgId, userId, { role, invitedBy }, { session } = {}) {
    const result = await Membership.findOneAndUpdate(
      { orgId, userId, status: 'invited' },
      { $set: { role, invitedBy, updatedAt: new Date() } },
      { returnDocument: 'after', session }
    );
    if (result) return result;
    try {
      return (await Membership.create([{ orgId, userId, role, status: 'invited', invitedBy }], { session }))[0];
    } catch (err) {
      if (/** @type {any} */ (err).code === 11000) return null; // became a member (or was invited) between the two steps: nothing to add
      throw err;
    }
  },

  // The invitations addressed to this person, across every organization they were invited to: the person's own rows by definition.
  /**
   * @param {any} userId
   * @param {Date} cutoff
   */
  listInvitedForUser(userId, cutoff) {
    return Membership.find({ userId, status: 'invited', updatedAt: { $gt: cutoff } }, null, { allowCrossTenant: true })
      .sort({ updatedAt: -1, _id: -1 })
      .populate('orgId', 'name');
  },

  // The invitation a person is about to answer, found only to learn which organization's lock to take. Null when it is not theirs, not invited or expired.
  /**
   * @param {any} userId
   * @param {any} membershipId
   * @param {Date} cutoff
   */
  findInvitedForUser(userId, membershipId, cutoff) {
    return Membership.findOne({ _id: membershipId, userId, status: 'invited', updatedAt: { $gt: cutoff } }, 'orgId', { allowCrossTenant: true }).lean();
  },

  // Deletes the invited memberships a person sent (in one organization, or in every one when orgId is null). Returns what was deleted
  // ({ orgId, role }). Runs inside the caller's transaction.
  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {Date} cutoff
   * @param {{ session?: any }} options
   * @returns {Promise<{ orgId: any, role: string }[]>}
   */
  async withdrawInvitedBy(orgId, userId, cutoff, { session } = {}) {
    const scope = orgId ? { orgId } : {};
    const options = { session, ...(orgId ? {} : { allowCrossTenant: true }) };
    const rows = await Membership.find({ ...scope, invitedBy: userId, status: 'invited', updatedAt: { $gt: cutoff } }, 'orgId role', options).lean();
    if (rows.length) await Membership.deleteMany({ ...scope, _id: { $in: rows.map((r) => r._id) }, status: 'invited' }, options);
    return rows.map((r) => ({ orgId: r.orgId, role: r.role }));
  },

  // Accepting: invited -> active, once. The filter holds everything that makes it theirs and still valid, so of two accepts at once
  // exactly one gets the row and anyone else's invitation, an expired one or an answered one gets null.
  /**
   * @param {any} userId
   * @param {any} membershipId
   * @param {Date} cutoff
   * @param {{ session?: any }} options
   */
  async acceptInvited(userId, membershipId, cutoff, { session } = {}) {
    const accepted = await Membership.findOneAndUpdate(
      { _id: membershipId, userId, status: 'invited', updatedAt: { $gt: cutoff } },
      { $set: { status: 'active' } },
      { returnDocument: 'after', allowCrossTenant: true, session }
    );
    return accepted;
  },

  // Declining: the invitation is deleted, once, and only by its own person.
  /**
   * @param {any} userId
   * @param {any} membershipId
   */
  declineInvited(userId, membershipId) {
    return Membership.findOneAndDelete({ _id: membershipId, userId, status: 'invited' }, { allowCrossTenant: true });
  },

  // An administrator cancels an invitation of THEIR organization: only an invited row, never an active member.
  /**
   * @param {any} orgId
   * @param {any} membershipId
   * @param {{ session?: any }} options
   */
  cancelInvited(orgId, membershipId, { session } = {}) {
    return Membership.findOneAndDelete({ _id: membershipId, orgId, status: 'invited' }, { session });
  },

  /**
   * @param {any} orgId
   * @param {Date} cutoff
   */
  listInvited(orgId, cutoff) {
    return Membership.find({ orgId, status: 'invited', updatedAt: { $gt: cutoff } }).populate('userId', 'email').sort({ updatedAt: -1 }).lean();
  },

  // One membership of this organization, whatever its status.
  /**
   * @param {any} orgId
   * @param {any} membershipId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  findInOrg(orgId, membershipId, { session } = {}) {
    return Membership.findOne({ _id: membershipId, orgId }, null, { session }).lean();
  },

  // How many ACTIVE administrators the organization has besides this membership (invited and suspended ones do not count).
  /**
   * @param {any} orgId
   * @param {any} exceptMembershipId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  countOtherActiveAdmins(orgId, exceptMembershipId, { session } = {}) {
    return Membership.countDocuments({ orgId, role: 'org_admin', status: 'active', _id: { $ne: exceptMembershipId } }, { session });
  },

  // Sets the role of a member of this organization (not of an invitation, whose role is the inviter's to set). Null: no such member.
  /**
   * @param {any} orgId
   * @param {any} membershipId
   * @param {string} role
   * @param {{ session?: import('mongoose').ClientSession }} param3
   */
  async setRole(orgId, membershipId, role, { session } = {}) {
    const updated = await Membership.findOneAndUpdate({ _id: membershipId, orgId, status: { $ne: 'invited' } }, { $set: { role } }, { returnDocument: 'after', session }).lean();
    return updated;
  },

  /**
   * @param {any} membershipId
   * @param {any} orgId
   * @param {{ session?: import('mongoose').ClientSession }} param2
   */
  async deleteById(membershipId, orgId, { session } = {}) {
    return Membership.deleteOne({ _id: membershipId, orgId }, { session });
  },
};
