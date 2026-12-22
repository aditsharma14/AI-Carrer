const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// One schema covers every async AI job in the system. A resume parse and a
// candidate-ranking batch look structurally identical from the outside —
// "something is running, here's its status, here's the result when done" —
// so they share one model instead of five near-duplicate ones.
const aiJobSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    type: {
      type: String,
      enum: ['resume-parse', 'ats-score', 'job-matching', 'candidate-ranking', 'interview-generation', 'embed-resume-version', 'embed-job'],
      required: true,
    },
    status: {
      type: String,
      enum: ['queued', 'processing', 'done', 'failed_needs_review'],
      default: 'queued',
    },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    payload: { type: Schema.Types.Mixed }, // the input the job was started with
    result: { type: Schema.Types.Mixed }, // the output, once status === 'done'
    error: { type: String, default: null }, // why it failed, once status === 'failed_needs_review'
    lastError: { type: String, default: null }, // the most recent failed attempt that is still being retried
    attempts: { type: Number, default: 0 },
    // The holder of the lease: a random token made at every claim. heartbeat, complete, release and markFailed must present it, so a worker
    // whose lease was taken over (it was slow, or cut off) cannot overwrite the newer one. Null while the row is not processing.
    claimToken: { type: String, default: null },
    // How many times the sweeper (or a takeover) had to reclaim this row because its worker was lost. At the limit the job is stopped for review.
    reclaims: { type: Number, default: 0 },
    heartbeatAt: { type: Date, default: null }, // when the holder last renewed the lease (updatedAt moves with it)
    // Retention (roadmap decision D3): payloads and results are kept 30 days. The TTL
    // index below removes the row at this time. Rows created before this field existed
    // have none and are not expired.
    expiresAt: { type: Date, default: () => new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
  },
  { timestamps: true }
);

// Serves "is this job done yet" (by id, via _id index automatically) and
// "show me this org's recent jobs of type X" for an admin/debug view.
aiJobSchema.index({ orgId: 1, status: 1, type: 1 });
// Serves the sweeper's cross-tenant "queued for too long" scan.
aiJobSchema.index({ status: 1, updatedAt: 1 });
aiJobSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

aiJobSchema.plugin(tenantScopePlugin);

module.exports = model('AiJob', aiJobSchema);
