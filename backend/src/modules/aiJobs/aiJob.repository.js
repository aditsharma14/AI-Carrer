const AiJob = require('./aiJob.model');

module.exports = {
  create({ orgId, type, createdBy, payload }) {
    return AiJob.create({ orgId, type, createdBy, payload });
  },

  // CROSS-TENANT on purpose (allowCrossTenant): the sweeper is a system process that
  // serves every organization, so it has no single orgId to filter by. It reads only
  // stranded 'queued' rows and re-adds them to the queue under their own orgId; it
  // changes no data and returns nothing to any user.
  findStaleQueued(olderThan, limit = 100) {
    return AiJob.find({ status: 'queued', updatedAt: { $lt: olderThan } }, null, { allowCrossTenant: true })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
  },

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
  claim(orgId, jobId, { leaseMs }) {
    const expired = new Date(Date.now() - leaseMs);
    return AiJob.findOneAndUpdate(
      { _id: jobId, orgId, $or: [{ status: 'queued' }, { status: 'processing', updatedAt: { $lt: expired } }] },
      { $set: { status: 'processing' }, $inc: { attempts: 1 } },
      { new: true }
    );
  },

  // processing -> done.
  complete(orgId, jobId, result) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: 'processing' }, { $set: { status: 'done', result, error: null, lastError: null } }, { new: true });
  },

  // processing -> queued, after a failed attempt that BullMQ will retry. The message
  // is kept in lastError, not `error`, which the API only reports for a final failure.
  release(orgId, jobId, errorMessage) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: 'processing' }, { $set: { status: 'queued', lastError: errorMessage } }, { new: true });
  },

  // queued | processing -> failed_needs_review. A row that is already done (or already
  // failed) is left alone: a late failure must never overwrite a result.
  markFailed(orgId, jobId, errorMessage) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId, status: { $in: ['queued', 'processing'] } }, { $set: { status: 'failed_needs_review', error: errorMessage } }, { new: true });
  },
};
