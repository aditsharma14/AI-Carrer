const { Schema, model } = require('mongoose');

// A single-use token for one account action (AUTH-01): confirming an email address, or choosing a new
// password. Not tenant-scoped, like User: it belongs to a person.
//
//   tokenHash  sha256 of the secret half of the token (the token itself is never stored: a database
//              read cannot be turned into a working link). The secret is 256 random bits, so a fast
//              hash is right; bcrypt would only slow down a guess that is already impossible.
//   email      for 'verify_email' and 'change_email': the address the link confirms. If the person has since changed it,
//              the link confirms nothing.
//   usedAt     set when the token is spent, atomically, so a link works once.
//   expiresAt  a TTL index removes the row after this; the application also refuses it.
const accountTokenSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    purpose: { type: String, enum: ['verify_email', 'reset_password', 'change_email'], required: true },
    tokenHash: { type: String, required: true },
    email: { type: String, default: null },
    // The credentialVersion of the person when the link was issued: if a password or address change has happened since, it is refused.
    credentialVersion: { type: Number, default: 0 },
    usedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

accountTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
accountTokenSchema.index({ userId: 1, purpose: 1, createdAt: -1 });
accountTokenSchema.index({ tokenHash: 1 }, { unique: true });

module.exports = model('AccountToken', accountTokenSchema);
