const Membership = require('./membership.model');
const membershipCache = require('./membershipCache');

module.exports = {
  /**
   * @param {{ orgId?: import("mongoose").ObjectIdQueryTypeCasting | undefined; userId?: import("mongoose").ObjectIdQueryTypeCasting | undefined; role?: RegExp | "org_admin" | "recruiter" | "hiring_manager" | "interviewer" | "seeker" | undefined; status?: RegExp | "active" | "invited" | "suspended" | undefined; invitedBy?: import("mongoose").ObjectIdQueryTypeCasting | null | undefined; createdAt?: import("mongoose").DateQueryTypeCasting | undefined; updatedAt?: import("mongoose").DateQueryTypeCasting | undefined; _id?: import("mongoose").ObjectIdQueryTypeCasting | undefined; }} data
   * @param {{ session?: import('mongoose').ClientSession }} param1
   */
  async create(data, { session } = {}) {
    const [membership] = await Membership.create([data], { session });
    membershipCache.invalidate();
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
   * @param {any} userId
   * @param {{ session?: any }} param1
   */
  findAllByUserId(userId, { session } = {}) {
    return Membership.find({ userId }, null, { allowCrossTenant: true, session }).lean();
  },

  /**
   * @param {any} orgId
   * @param {import("mongoose").Types.ObjectId} userId
   */
  findByOrgAndUser(orgId, userId) {
    return Membership.findOne({ orgId, userId });
  },

  /**
   * @param {any} orgId
   */
  listByOrg(orgId) {
    return Membership.find({ orgId }).populate('userId', 'name email').sort({ createdAt: -1 });
  },

  /**
   * @param {any} membershipId
   * @param {any} orgId
   * @param {any} status
   */
  async updateStatus(membershipId, orgId, status) {
    const updated = await Membership.findOneAndUpdate({ _id: membershipId, orgId }, { status }, { returnDocument: 'after' });
    membershipCache.invalidate();
    return updated;
  },

  /**
   * @param {any} membershipId
   * @param {any} orgId
   */
  async deleteById(membershipId, orgId) {
    const result = await Membership.deleteOne({ _id: membershipId, orgId });
    membershipCache.invalidate();
    return result;
  },
};
