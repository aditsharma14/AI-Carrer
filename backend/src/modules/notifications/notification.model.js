const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// In-app notifications: written by other modules/processors via notification.service.js's notify(), read by their owner through
// notification.routes.js (ADR 0039): the list, the unread count and marking read, all keyed by the caller's own user id.
const notificationSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, required: true }, // e.g. 'resume-parsed', 'matching-complete', 'interview-generated'
    message: { type: String, required: true },
    link: { type: String, default: null },
    readAt: { type: Date, default: null },
    // Optional idempotency key (for example 'resume-parsed:<aiJobId>'). A second
    // notification with the same key for the same user is not created (JOB-01).
    dedupeKey: { type: String },
  },
  { timestamps: true }
);

notificationSchema.index({ orgId: 1, userId: 1, createdAt: -1 });
notificationSchema.index({ orgId: 1, userId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });

// The person's own list reads across organizations, newest first.
notificationSchema.index({ userId: 1, createdAt: -1, _id: -1 });

notificationSchema.plugin(tenantScopePlugin);

module.exports = model('Notification', notificationSchema);
