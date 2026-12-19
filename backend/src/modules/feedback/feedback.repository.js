const Feedback = require('./feedback.model');

// Every query names the organization (the tenant plugin refuses one that does not).
module.exports = {
  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ message: string, rating?: number, page?: string }} data
   */
  create(orgId, userId, { message, rating, page }) {
    return Feedback.create({ orgId, userId, message, rating, page });
  },

  /**
   * @param {any} orgId
   * @param {number} [limit]
   */
  listByOrg(orgId, limit = 50) {
    return Feedback.find({ orgId }).sort({ createdAt: -1 }).limit(limit).lean();
  },
};
