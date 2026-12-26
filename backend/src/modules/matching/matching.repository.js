const mongoose = require('mongoose');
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

  // One page of the ranked list: best score first, ties by _id, after the row the cursor names (score, id). limit + 1 rows, so the caller
  // can tell whether there is more without a count.
  /**
   * @param {import('mongoose').Types.ObjectId | string} orgId
   * @param {import('mongoose').Types.ObjectId | string} jobId
   * @param {{ after?: { score: number, id: string } | null, limit: number }} param2
   */
  pageByScore(orgId, jobId, { after, limit }) {
    const filter = after ? { orgId, jobId, $or: [{ score: { $lt: after.score } }, { score: after.score, _id: { $gt: after.id } }] } : { orgId, jobId };
    return MatchResult.find(filter).sort({ score: -1, _id: 1 }).limit(limit + 1).lean();
  },

  // Says whether the scores of this job are the same as a moment ago: how many there are, the newest change and their sum. A page of the
  // ranked list is read against a cursor; if the ranking changed between two pages the cursor no longer points at the same place and people
  // would be skipped or shown twice, so the cursor carries this and the next page refuses to go on when it differs (CAR-3).
  /**
   * @param {import('mongoose').Types.ObjectId | string} orgId
   * @param {import('mongoose').Types.ObjectId | string} jobId
   */
  async rankingStamp(orgId, jobId) {
    const [row] = await MatchResult.aggregate([{ $match: { orgId: new mongoose.Types.ObjectId(String(orgId)), jobId: new mongoose.Types.ObjectId(String(jobId)) } }, { $group: { _id: null, n: { $sum: 1 }, at: { $max: '$updatedAt' }, sum: { $sum: '$score' } } }]);
    return row ? `${row.n}.${row.at ? new Date(row.at).getTime() : 0}.${row.sum}` : '0';
  },

  // The applications of this job that already have a score (ids only), so the page of the ones that do not can leave them out.
  /**
   * @param {import('mongoose').Types.ObjectId | string} orgId
   * @param {import('mongoose').Types.ObjectId | string} jobId
   */
  async scoredApplicationIds(orgId, jobId) {
    return MatchResult.distinct('applicationId', { orgId, jobId });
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
