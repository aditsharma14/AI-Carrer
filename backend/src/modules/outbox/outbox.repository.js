const Outbox = require('./outbox.model');

const SYSTEM = { allowCrossTenant: true }; // the relay is a system process that serves every organization

module.exports = {
  /**
   * @param {import("mongoose").Types.ObjectId} orgId
   * @param {string} type
   * @param {{ applicationId: string; jobId: string; recruiterUserId?: string; round?: number; jobTitle?: string; candidateUserId?: string; candidateOrgId?: string; status?: string; }} payload
   * @param {{ session?: import('mongoose').ClientSession }} param3
   */
  add(orgId, type, payload, { session } = {}) {
    return Outbox.create([{ orgId, type, payload }], { session }).then(([row]) => row);
  },
  // Claims ONE due row by moving its availableAt forward (a lease): two relays never hold the same row, and a relay that crashes
  // loses its lease and the row becomes due again. Counts the attempt.
  /**
   * @param {Date} now
   * @param {number} leaseMs
   */
  claimDue(now, leaseMs) {
    return Outbox.findOneAndUpdate(
      { status: 'pending', availableAt: { $lte: now } },
      { $set: { availableAt: new Date(now.getTime() + leaseMs) }, $inc: { attempts: 1 } },
      { ...SYSTEM, returnDocument: 'after', sort: { availableAt: 1 } },
    ).lean();
  },
  /**
   * @param {import("mongoose").Types.ObjectId} id
   * @param {Date} now
   */
  markSent(id, now) {
    return Outbox.updateOne(/** @type {any} */ ({ _id: id, status: 'pending' }), { $set: { status: 'sent', sentAt: now } }, /** @type {any} */ (SYSTEM));
  },
  /**
   * @param {import("mongoose").Types.ObjectId} id
   * @param {Date} availableAt
   * @param {any} error
   */
  retryLater(id, availableAt, error) {
    return Outbox.updateOne(/** @type {any} */ ({ _id: id, status: 'pending' }), { $set: { availableAt, lastError: String(error).slice(0, 300) } }, /** @type {any} */ (SYSTEM));
  },
  /**
   * @param {import("mongoose").Types.ObjectId} id
   * @param {any} error
   */
  markDead(id, error) {
    return Outbox.updateOne(/** @type {any} */ ({ _id: id, status: 'pending' }), { $set: { status: 'dead', lastError: String(error).slice(0, 300) } }, /** @type {any} */ (SYSTEM));
  },
  countByStatus() {
    return Outbox.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]).option(SYSTEM);
  },
};
