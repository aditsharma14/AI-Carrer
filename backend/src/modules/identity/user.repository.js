const User = require('./user.model');

// Also not tenant-scoped — a user's identity exists independently of any
// one organization. Lean queries (.lean()) are used for reads that only
// need plain data (e.g. checking "does this email exist") — skipping
// Mongoose document hydration is a small but real win on a hot path like login.
module.exports = {
  // Repositories that take part in a transaction accept an optional { session }
  // last, and pass it to the query (lib/transaction.js). Without one they behave as before.
  async create(data, { session } = {}) {
    const [user] = await User.create([data], { session });
    return user;
  },
  findById(userId) {
    return User.findById(userId);
  },
  // Display names only, for a set of ids (candidate name search lists names; nothing else is read).
  findNamesByIds(userIds) {
    return User.find({ _id: { $in: userIds } }, { name: 1 }).lean();
  },
  findByEmail(email) {
    return User.findOne({ email: email.toLowerCase() });
  },
  existsByEmail(email) {
    return User.exists({ email: email.toLowerCase() });
  },
  updateById(userId, updates, { session } = {}) {
    return User.findByIdAndUpdate(userId, updates, { new: true, session });
  },
  // A reset link arrives at the account's own mailbox, so spending it also shows the mailbox is the owner's:
  // the address counts as verified from now on if it was not already. One pipeline update, so both land together.
  // $literal: a bcrypt hash starts with '$', which an aggregation expression would read as a field path.
  setPasswordAndConfirmMailbox(userId, passwordHash, { session } = {}) {
    return User.findByIdAndUpdate(userId, [{ $set: { passwordHash: { $literal: passwordHash }, emailVerifiedAt: { $ifNull: ['$emailVerifiedAt', '$$NOW'] } } }], { new: true, session, updatePipeline: true });
  },
  // Only when the address is still the one that was verified: a link for an old address verifies nothing.
  markEmailVerified(userId, email) {
    return User.findOneAndUpdate({ _id: userId, email: email.toLowerCase(), emailVerifiedAt: null }, { $set: { emailVerifiedAt: new Date() } }, { new: true });
  },
  deleteById(userId, { session } = {}) {
    return User.deleteOne({ _id: userId }, { session });
  },
};
