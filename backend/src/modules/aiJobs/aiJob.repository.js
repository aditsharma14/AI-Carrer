const AiJob = require('./aiJob.model');

module.exports = {
  /**
   * @param {{ orgId: any, type: any, createdBy: any, payload: { v: number; } }} param0
   */
  create({ orgId, type, createdBy, payload }) {
    return AiJob.create({ orgId, type, createdBy, payload });
  },

  // CROSS-TENANT on purpose (allowCrossTenant): the sweeper is a system process that
  // serves every organization, so it has no single orgId to filter by. It reads only
  // stranded 'queued' rows and re-adds them to the queue under their own orgId; it
  // changes no data and returns nothing to any user.
  /**
   * @param {Date} olderThan
   */
  findStaleQueued(olderThan, limit = 100) {
    return AiJob.find({ status: 'queued', updatedAt: { $lt: olderThan } }, null, { allowCrossTenant: true })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
  },

  // CROSS-TENANT on purpose, like findStaleQueued: rows still 'processing' whose lease ran out, so the worker that held them is gone.
  /** @param {Date} cutoff */
  findExpiredProcessing(cutoff, limit = 100) {
    return AiJob.find({ status: 'processing', updatedAt: { $lt: cutoff } }, null, { allowCrossTenant: true }).sort({ updatedAt: 1 }).limit(limit).lean();
  },

  // processing -> queued for a row whose lease ran out (the sweeper, after a worker died). Compare-and-set on the status AND the lease, so a
  // row that finished, or that another sweeper already took, matches nothing.
  /** @param {any} orgId @param {any} jobId @param {Date} cutoff */
  reclaimExpired(orgId, jobId, cutoff) {
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, status: 'processing', updatedAt: { $lt: cutoff } },
      { $set: { status: 'queued', lastError: 'the worker holding this job was lost (its lease ran out); queued again' } },
      { new: true }
    );
  },

  /**
   * @param {any} orgId
   * @param {any} jobId
   */
  findByIdScoped(orgId, jobId) {
    return AiJob.findOne({ _id: jobId, orgId });
  },

  // The state machine (see queue/runAiJob.js). Every transition is a compare-and-set:
  // the filter names the status the row must be in, so a delivery that lost the race
  // matches nothing and gets null back instead of overwriting the winner. orgId is
  // mandatory (the tenant plugin refuses an update without it).

  // queued -> processing, counting the attempt. Also takes over a 'processing' row
  // whose lease has run out (the worker holding it crashed). Null when another
  // delivery holds it, or it is already finished.
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {{ leaseMs: number }} param2
   */
  claim(orgId, jobId, { leaseMs }) {
    const expired = new Date(Date.now() - leaseMs);
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, $or: [{ status: 'queued' }, { status: 'processing', updatedAt: { $lt: expired } }] },
      { $set: { status: 'processing' }, $inc: { attempts: 1 } },
      { new: true }
    );
  },

  // processing -> done.
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any} result
   */
  complete(orgId, jobId, result) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: 'processing' }, { $set: { status: 'done', result, error: null, lastError: null } }, { new: true });
  },

  // processing -> queued, after a failed attempt that BullMQ will retry. The message
  // is kept in lastError, not `error`, which the API only reports for a final failure.
  /**
   * @param {any} orgId
   * @param {any} jobId
   * @param {any} errorMessage
   */
  release(orgId, jobId, errorMessage) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: 'processing' }, { $set: { status: 'queued', lastError: errorMessage } }, { new: true });
  },

  // The dead-letter view (D2): this organization's final-failed rows, oldest first, optionally of one type.
  /** @param {*} orgId @param {{ type?: string, limit?: number }} [options] */
  listFailed(orgId, { type, limit = 50 } = {}) {
    /** @type {Record<string, any>} */
    const filter = { orgId, status: 'failed_needs_review' };
    if (type) filter.type = type;
    return AiJob.find(filter).sort({ updatedAt: 1 }).limit(limit).lean();
  },

  // failed_needs_review -> queued, for a deliberate replay (queue/replay.js). Compare-and-set on the failed status, so a row
  // that was already replayed (or finished) is left alone. The attempt counter restarts: a replay gets a full retry budget.
  /** @param {*} orgId @param {*} jobId */
  requeueFailed(orgId, jobId) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: 'failed_needs_review' }, { $set: { status: 'queued', attempts: 0, error: null } }, { new: true });
  },

  // queued | processing -> failed_needs_review. A row that is already done (or already
  // failed) is left alone: a late failure must never overwrite a result.
  /**
   * @param {any} orgId
   * @param {import("mongoose").Types.ObjectId} jobId
   * @param {string} errorMessage
   */
  markFailed(orgId, jobId, errorMessage) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: { $in: ['queued', 'processing'] } }, { $set: { status: 'failed_needs_review', error: errorMessage } }, { new: true });
  },
};
