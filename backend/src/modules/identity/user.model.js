const { Schema, model } = require('mongoose');

// A login identity. Deliberately NOT tenant-scoped — a person is one user
// document no matter how many organizations they belong to; which orgs and
// with which role is entirely the Membership model's job.
const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    // Refresh tokens live in the Session collection (session.model.js), one row per
    // device. The old single `refreshTokenHash` field is gone: documents that still
    // carry it are harmless (the field is simply never read), and those users sign in
    // again once, because their old refresh token names no session.
  },
  { timestamps: true }
);

module.exports = model('User', userSchema);
