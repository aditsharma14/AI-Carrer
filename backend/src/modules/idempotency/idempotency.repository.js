const IdempotencyKey = require('./idempotencyKey.model');

module.exports = {
  // Inserts the claim. Throws the duplicate-key error (code 11000) when the key already exists.
  claim(orgId, userId, key, requestHash, lockedUntil) {
    return IdempotencyKey.create({ orgId, userId, key, requestHash, lockedUntil });
  },
  find(orgId, userId, key) {
    return IdempotencyKey.findOne({ orgId, userId, key }).lean();
  },
  // A request that died mid-flight leaves 'in_progress' with a lapsed lock: exactly one retry takes it over (compare-and-set on the lock).
  takeOver(orgId, userId, key, now, lockedUntil) {
    return IdempotencyKey.findOneAndUpdate({ orgId, userId, key, state: 'in_progress', lockedUntil: { $lt: now } }, { $set: { lockedUntil } }, { new: true }).lean();
  },
  complete(orgId, userId, key, response) {
    return IdempotencyKey.updateOne({ orgId, userId, key }, { $set: { state: 'done', response } });
  },
  release(orgId, userId, key) {
    return IdempotencyKey.deleteOne({ orgId, userId, key });
  },
};
