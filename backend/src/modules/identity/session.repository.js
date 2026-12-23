const Session = require('./session.model');
const sessionCache = require('./sessionCache');

// Sessions are not tenant-scoped (see session.model.js), so these take no orgId.
module.exports = {
  /**
   * @param {{ userId?: import("mongoose").ObjectIdQueryTypeCasting | undefined; familyId?: string | RegExp | undefined; tokenHash?: string | RegExp | undefined; deviceLabel?: string | RegExp | undefined; lastUsedAt?: import("mongoose").DateQueryTypeCasting | undefined; expiresAt?: import("mongoose").DateQueryTypeCasting | undefined; revokedAt?: import("mongoose").DateQueryTypeCasting | null | undefined; createdAt?: import("mongoose").DateQueryTypeCasting | undefined; updatedAt?: import("mongoose").DateQueryTypeCasting | undefined; _id?: import("mongoose").ObjectIdQueryTypeCasting | undefined; }} data
   */
  /**
   * @param {any} data
   * @param {{ session?: any }} [options]
   */
  async create(data, { session } = {}) {
    const [created] = await Session.create([data], { session });
    return created;
  },

  /**
   * @param {any} sessionId
   */
  findById(sessionId) {
    return Session.findById(sessionId);
  },

  // Compare-and-set: replaces the token hash only if it is still the one the caller
  // presented, so of two simultaneous refreshes with the same token exactly one wins.
  // Null when the session is revoked or the hash had already moved on.
  /**
   * @param {import("mongoose").Types.ObjectId} sessionId
   * @param {string} expectedHash
   * @param {string} newHash
   * @param {Date} expiresAt
   */
  rotate(sessionId, expectedHash, newHash, expiresAt) {
    return Session.findOneAndUpdate(
      { _id: sessionId, tokenHash: expectedHash, revokedAt: null },
      { $set: { tokenHash: newHash, lastUsedAt: new Date(), expiresAt } },
      { returnDocument: 'after' }
    );
  },

  /**
   * @param {string} familyId
   */
  async revokeFamily(familyId) {
    const result = await Session.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    sessionCache.clear();
    return result;
  },

  /**
   * @param {any} sessionId
   * @param {any} userId
   */
  async revokeOne(sessionId, userId) {
    const result = await Session.updateOne({ _id: sessionId, userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    sessionCache.clear();
    return result;
  },

  /**
   * @param {import("mongoose").Types.ObjectId} userId
   * @param {{ session?: import('mongoose').ClientSession }} param1
   */
  async revokeAllForUser(userId, { session } = {}) {
    const result = await Session.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session });
    sessionCache.clear();
    return result;
  },

  // Account deletion: the rows go, not just their tokens.
  /**
   * @param {any} userId
   * @param {{ session?: any }} param1
   */
  async deleteAllForUser(userId, { session } = {}) {
    const result = await Session.deleteMany({ userId }, { session });
    sessionCache.clear();
    return result;
  },

  /**
   * @param {any} userId
   */
  listActiveForUser(userId) {
    return Session.find({ userId, revokedAt: null }).sort({ lastUsedAt: -1 }).lean();
  },
};
