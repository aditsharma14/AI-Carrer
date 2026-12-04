const { Schema, model } = require('mongoose');

// One signed-in device (SEC-02). Not tenant-scoped, like User: a session belongs to a
// person, not to an organization.
//
//   familyId   every refresh token ever issued on this sign-in belongs to one family.
//              Presenting a token that was already rotated away revokes the family.
//   tokenHash  sha256 of the CURRENT refresh token (never the token). Refresh replaces
//              it, so an older token no longer matches: that mismatch is how reuse is seen.
//   expiresAt  when the refresh token would expire; a TTL index deletes the row then.
const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    familyId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true },
    deviceLabel: { type: String, default: '' }, // the User-Agent, trimmed; only to tell devices apart in a list
    lastUsedAt: { type: Date, default: Date.now },
    revokedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = model('Session', sessionSchema);
