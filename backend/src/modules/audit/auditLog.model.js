const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// Append-only trail of significant actions (member invited/removed, org
// settings changed, job posted, etc.) — written via audit.service.js's
// record(), never updated or deleted. Read by an organization's administrator
// through GET /audit-log (audit.routes.js); nothing edits or deletes an entry.
const auditLogSchema = new Schema(
  {
    // null for an account-level event (sign-in, password change, log out everywhere): those
    // belong to a person, not to one organization.
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', default: null, index: true },
    actorUserId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    action: { type: String, required: true }, // e.g. 'member.invited', 'org.settings_updated'
    targetType: { type: String, default: null }, // e.g. 'Membership', 'Organization'
    targetId: { type: Schema.Types.ObjectId, default: null },
    metadata: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

auditLogSchema.index({ orgId: 1, createdAt: -1, _id: -1 }); // the audit page sorts by (createdAt, _id): without _id in the index Mongo sorts in memory (found by test/integration/queryPlans.test.js)
auditLogSchema.index({ actorUserId: 1, createdAt: -1 });
// The administrator's log filtered by actor or by action (GET /audit-log).
auditLogSchema.index({ orgId: 1, actorUserId: 1, createdAt: -1, _id: -1 });
auditLogSchema.index({ orgId: 1, action: 1, createdAt: -1, _id: -1 });

auditLogSchema.plugin(tenantScopePlugin);

module.exports = model('AuditLog', auditLogSchema);
