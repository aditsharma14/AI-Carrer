const OrgStats = require('./orgStats.model');

module.exports = {
  /** @param {*} orgId */
  findByOrg(orgId) {
    return OrgStats.findOne({ orgId });
  },

  /** @param {*} orgId @param {*} stats */
  upsert(orgId, stats) {
    return OrgStats.findOneAndUpdate(
      { orgId },
      { orgId, ...stats, computedAt: new Date() },
      { upsert: true, returnDocument: 'after' }
    );
  },
};
