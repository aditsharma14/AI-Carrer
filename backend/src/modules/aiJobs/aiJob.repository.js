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

  // orgId is mandatory here, not optional — AiJob has tenantScopePlugin
  // applied (see aiJob.model.js), which throws on any findOneAndUpdate-family
  // query missing orgId in its filter. findByIdAndUpdate is a thin wrapper
  // around findOneAndUpdate, so it was hitting that throw on every call:
  // every worker process has orgId on job.data already (see queue/queues.js's
  // enqueueAiJob, which always adds it to the job payload), so this is purely
  // about threading a value callers already have, not looking anything up.
  markProcessing(orgId, jobId) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId }, { status: 'processing', $inc: { attempts: 1 } });
  },

  markDone(orgId, jobId, result) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId }, { status: 'done', result, error: null });
  },

  markFailed(orgId, jobId, errorMessage) {
    return AiJob.findOneAndUpdate({ _id: jobId, orgId }, { status: 'failed_needs_review', error: errorMessage });
  },
};
