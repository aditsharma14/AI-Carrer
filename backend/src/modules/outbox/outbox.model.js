const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// Transactional outbox: a row is written in the SAME Mongo transaction as the business write that caused it, so "the application was
// saved but nobody was told" cannot happen; a relay delivers the row afterwards, at least once (handlers must be idempotent).
const schema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    type: { type: String, required: true }, // e.g. 'application.created'
    payload: { type: Schema.Types.Mixed, default: {} },
    status: { type: String, enum: ['pending', 'sent', 'dead'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    availableAt: { type: Date, default: Date.now }, // next try; also the lease of a row a relay is working on
    lastError: String,
    createdAt: { type: Date, default: Date.now },
    sentAt: Date,
  },
  { versionKey: false },
);
schema.index({ status: 1, availableAt: 1 });
schema.index({ sentAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 }); // delivered rows are kept a week for debugging, then expire
schema.plugin(tenantScopePlugin);

module.exports = model('Outbox', schema);
