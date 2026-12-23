const { Schema, model } = require('mongoose');
const tenantScopePlugin = require('../../plugins/tenantScope.plugin');

// An invitation to an address that had NO account when it was sent (ADR 0037). The person gets a signup link; the link's secret is
// never stored, only its sha256 (the same rule as account tokens), so a database read cannot be turned into a working link.
// An address that already has an account gets an `invited` Membership instead, which that person lists and answers in the app.
//
//   status     pending until it is used (accepted, by signing up with the link) or cancelled by an administrator.
//   expiresAt  the application refuses the link after this; a TTL index removes the row at that moment (what happened to it stays in the audit log).
const orgInviteSchema = new Schema(
  {
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: ['org_admin', 'recruiter', 'hiring_manager', 'interviewer'], required: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true },
    status: { type: String, enum: ['pending', 'accepted', 'cancelled'], default: 'pending' },
    expiresAt: { type: Date, required: true },
    decidedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

orgInviteSchema.index({ tokenHash: 1 }, { unique: true });
// One pending invitation per address and organization: inviting again replaces it, and two invites at once cannot make two.
orgInviteSchema.index({ orgId: 1, email: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });
orgInviteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

orgInviteSchema.plugin(tenantScopePlugin);

module.exports = model('OrgInvite', orgInviteSchema);
