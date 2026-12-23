const MatchResult = require('./matchResult.model');

module.exports = {
  // Bulk-write once per matching run rather than N individual creates — a
  // job with 200 applications becomes one round-trip instead of 200.
  // Note: bulkWrite() bypasses Mongoose query middleware entirely, so
  // tenantScope.plugin.js's defense-in-depth check does NOT run here — every
  // op below must carry `orgId` by hand, in BOTH the filter and the $set.
  // (The filter used to omit it, so an upsert could match another tenant's
  // document; test/matchingTenancy.test.js now pins this for every op.)
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any[]} results
   * @param {{ session?: any }} options
   */
  async upsertMany(orgId, jobId, results, { session } = {}) {
    if (results.length === 0) return [];
    const ops = results.map((/** @type {{ applicationId: any; }} */ r) => ({
      updateOne: {
        filter: { orgId, jobId, applicationId: r.applicationId },
        update: { $set: { orgId, jobId, ...r } },
        upsert: true,
      },
    }));
    await MatchResult.bulkWrite(ops, { session });
    return MatchResult.find({ orgId, jobId }, null, { session }).sort({ score: -1 });
  },

  // The score of an application that was withdrawn: derived data, rebuilt by the next matching run if the candidate applies again.
  /**
   * @param {any} orgId
   * @param {any} applicationId
   * @param {{ session?: any }} options
   */
  deleteByApplication(orgId, applicationId, { session } = {}) {
    return MatchResult.deleteMany({ orgId, applicationId }, { session });
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any[]} rankedApplicationIds
   */
  async setRanks(orgId, jobId, rankedApplicationIds) {
    const ops = rankedApplicationIds.map((/** @type {any} */ applicationId, /** @type {number} */ index) => ({
      updateOne: { filter: { orgId, jobId, applicationId }, update: { $set: { rank: index + 1 } } },
    }));
    if (ops.length) await MatchResult.bulkWrite(ops);
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   */
  listByJob(orgId, jobId) {
    return MatchResult.find({ orgId, jobId }).sort({ rank: 1, score: -1 }).lean();
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {import("mongoose").Types.ObjectId} applicationId
   */
  findByJobAndApplication(orgId, jobId, applicationId) {
    return MatchResult.findOne({ orgId, jobId, applicationId });
  },
};
