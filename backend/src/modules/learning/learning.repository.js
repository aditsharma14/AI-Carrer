const LearningRec = require('./learningRec.model');

module.exports = {
  /**
   * @param {any} orgId
   * @param {any} userId
   * @param {{ skillGapReportId: import("mongoose").Types.ObjectId, items: any }} param2
   */
  create(orgId, userId, { skillGapReportId, items }) {
    return LearningRec.create({ orgId, userId, skillGapReportId, items });
  },

  /**
   * @param {any} orgId
   * @param {any} userId
   */
  findLatestByUser(orgId, userId) {
    return LearningRec.findOne({ orgId, userId }).sort({ createdAt: -1 });
  },
};
