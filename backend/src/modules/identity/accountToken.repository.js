const AccountToken = require('./accountToken.model');

// Account tokens are not tenant-scoped (see accountToken.model.js).
module.exports = {
  create(data, { session } = {}) {
    return AccountToken.create([data], { session }).then(([row]) => row);
  },

  // Spends the token if it is still valid: one atomic compare-and-set, so of two simultaneous uses
  // exactly one gets the row and the other gets null (as does an unknown, used or expired token).
  consume({ userId, purpose, tokenHash }, { session } = {}) {
    return AccountToken.findOneAndUpdate(
      { userId, purpose, tokenHash, usedAt: null, expiresAt: { $gt: new Date() } },
      { $set: { usedAt: new Date() } },
      { new: true, session }
    );
  },

  // Tokens of this purpose issued to this person since `since` (the per-person hourly limit).
  countSince(userId, purpose, since) {
    return AccountToken.countDocuments({ userId, purpose, createdAt: { $gte: since } });
  },

  // A newer link replaces the older ones: spend every unused token of this purpose.
  invalidateUnused(userId, purpose, { session } = {}) {
    return AccountToken.updateMany({ userId, purpose, usedAt: null }, { $set: { usedAt: new Date() } }, { session });
  },

  deleteAllForUser(userId, { session } = {}) {
    return AccountToken.deleteMany({ userId }, { session });
  },
};
