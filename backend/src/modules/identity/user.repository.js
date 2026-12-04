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
  findByEmail(email) {
    return User.findOne({ email: email.toLowerCase() });
  },
  existsByEmail(email) {
    return User.exists({ email: email.toLowerCase() });
  },
  updateById(userId, updates) {
    return User.findByIdAndUpdate(userId, updates, { new: true });
  },
  setRefreshTokenHash(userId, refreshTokenHash, { session } = {}) {
    return User.findByIdAndUpdate(userId, { refreshTokenHash }, { session });
  },
};
