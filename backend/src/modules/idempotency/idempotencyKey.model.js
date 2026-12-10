const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// One row per (organization, user, Idempotency-Key). `state` is 'in_progress' while the first request runs and 'done' once its
// response is stored; a repeat of the same request then gets that response back instead of running again.
const schema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
    state: { type: String, enum: ['in_progress', 'done'], default: 'in_progress' },
    lockedUntil: { type: Date, required: true },
    response: { status: Number, body: Schema.Types.Mixed },
    createdAt: { type: Date, default: Date.now },
  },
  { versionKey: false },
);
schema.index({ orgId: 1, userId: 1, key: 1 }, { unique: true });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 24 * 60 * 60 }); // a key is remembered for 24 hours
schema.plugin(tenantScopePlugin);

module.exports = model('IdempotencyKey', schema);
