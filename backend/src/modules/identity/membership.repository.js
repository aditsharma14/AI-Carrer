const Membership = require('./membership.model');
const membershipCache = require('./membershipCache');

module.exports = {
  async create(data, { session } = {}) {
    const [membership] = await Membership.create([data], { session });
    membershipCache.invalidate();
    return membership;
  },

  // The one legitimately cross-tenant query in the app: a user's own
  // memberships, by definition, span every org they belong to. We satisfy
  // the tenantScope plugin explicitly via `allowCrossTenant` rather than
  // weakening the plugin for everyone else.
  findActiveByUserId(userId) {
    // Oldest first, so the order never depends on how MongoDB happens to return rows.
    return Membership.find({ userId, status: 'active' }, null, { allowCrossTenant: true })
      .sort({ createdAt: 1, _id: 1 })
      .populate('orgId', 'name plan');
  },

  findByOrgAndUser(orgId, userId) {
    return Membership.findOne({ orgId, userId });
  },

  listByOrg(orgId) {
    return Membership.find({ orgId }).populate('userId', 'name email').sort({ createdAt: -1 });
  },

  async updateStatus(membershipId, orgId, status) {
    const updated = await Membership.findOneAndUpdate({ _id: membershipId, orgId }, { status }, { new: true });
    membershipCache.invalidate();
    return updated;
  },

  async deleteById(membershipId, orgId) {
    const result = await Membership.deleteOne({ _id: membershipId, orgId });
    membershipCache.invalidate();
    return result;
  },
};
