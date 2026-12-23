const { Schema, model } = require('mongoose');

// The tenant. Every other tenant-owned document in the system (resumes,
// jobs, candidates...) carries this document's _id as `orgId`.
const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    plan: { type: String, enum: ['free', 'starter', 'growth', 'enterprise'], default: 'free' },
    // Bumped by anything that must not run twice at once against the same organization's membership (removing an administrator): two
    // transactions that both bump it conflict, and the second one runs again and sees what the first one did.
    membershipRevision: { type: Number, default: 0 },
    settings: {
      allowSeekerSelfSignup: { type: Boolean, default: true },
    },
  },
  { timestamps: true }
);

module.exports = model('Organization', organizationSchema);
