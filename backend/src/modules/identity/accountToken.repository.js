const AccountToken = require('./accountToken.model');

// Account tokens are not tenant-scoped (see accountToken.model.js).
module.exports = {
  /**
   * @param {{ userId?: import("mongoose").ObjectIdQueryTypeCasting | undefined; purpose?: RegExp | "verify_email" | "reset_password" | undefined; tokenHash?: string | RegExp | undefined; expiresAt?: import("mongoose").DateQueryTypeCasting | undefined; email?: string | RegExp | null | undefined; credentialVersion?: number | undefined; usedAt?: import("mongoose").DateQueryTypeCasting | null | undefined; createdAt?: import("mongoose").DateQueryTypeCasting | undefined; updatedAt?: import("mongoose").DateQueryTypeCasting | undefined; _id?: import("mongoose").ObjectIdQueryTypeCasting | undefined; }} data
   * @param {{ session?: any }} param1
   */
  create(data, { session } = {}) {
    return AccountToken.create([data], { session }).then(([row]) => row);
  },

  // Spends the token if it is still valid: one atomic compare-and-set, so of two simultaneous uses
  // exactly one gets the row and the other gets null (as does an unknown, used or expired token).
  /**
   * @param {{ userId?: string, purpose?: any, tokenHash?: string }} param0
   * @param {{ session?: any }} param1
   */
  consume({ userId, purpose, tokenHash }, { session } = {}) {
    return AccountToken.findOneAndUpdate(
      { userId, purpose, tokenHash, usedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { usedAt: new Date() } },
      { returnDocument: 'after', session }
    );
  },

  // Tokens of this purpose issued to this person since `since` (the per-person hourly limit).
  /**
   * @param {any} userId
   * @param {any} purpose
   * @param {Date} since
   */
  countSince(userId, purpose, since) {
    return AccountToken.countDocuments({ userId, purpose, createdAt: { $gte: since } });
  },

  // A newer link replaces the older ones: spend every unused token of this purpose.
  /**
   * @param {any} userId
   * @param {any} purpose
   * @param {{ session?: any }} param2
   */
  invalidateUnused(userId, purpose, { session } = {}) {
    return AccountToken.updateMany({ userId, purpose, usedAt: null }, { $set: { usedAt: new Date() } }, { session });
  },

  /**
   * Every unused link of this person, whatever it is for.
   * @param {any} userId
   * @param {{ session?: any }} param1
   */
  invalidateAllUnused(userId, { session } = {}) {
    return AccountToken.updateMany({ userId, usedAt: null }, { $set: { usedAt: new Date() } }, { session });
  },

  /**
   * @param {any} userId
   * @param {{ session?: any }} param1
   */
  deleteAllForUser(userId, { session } = {}) {
    return AccountToken.deleteMany({ userId }, { session });
  },
};
