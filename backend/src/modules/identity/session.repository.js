const Session = require('./session.model');
const sessionCache = require('./sessionCache');

// Sessions are not tenant-scoped (see session.model.js), so these take no orgId.
module.exports = {
  async create(data, { session } = {}) {
    const [created] = await Session.create([data], { session });
    return created;
  },

  findById(sessionId) {
    return Session.findById(sessionId);
  },

  // Compare-and-set: replaces the token hash only if it is still the one the caller
  // presented, so of two simultaneous refreshes with the same token exactly one wins.
  // Null when the session is revoked or the hash had already moved on.
  rotate(sessionId, expectedHash, newHash, expiresAt) {
    return Session.findOneAndUpdate(
      { _id: sessionId, tokenHash: expectedHash, revokedAt: null },
      { $set: { tokenHash: newHash, lastUsedAt: new Date(), expiresAt } },
      { new: true }
    );
  },

  async revokeFamily(familyId) {
    const result = await Session.updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    sessionCache.clear();
    return result;
  },

  async revokeOne(sessionId, userId) {
    const result = await Session.updateOne({ _id: sessionId, userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
    sessionCache.clear();
    return result;
  },

  async revokeAllForUser(userId, { session } = {}) {
    const result = await Session.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: new Date() } }, { session });
    sessionCache.clear();
    return result;
  },

  // Account deletion: the rows go, not just their tokens.
  async deleteAllForUser(userId, { session } = {}) {
    const result = await Session.deleteMany({ userId }, { session });
    sessionCache.clear();
    return result;
  },

  listActiveForUser(userId) {
    return Session.find({ userId, revokedAt: null }).sort({ lastUsedAt: -1 }).lean();
  },
};
