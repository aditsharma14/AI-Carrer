const User = require('./user.model');

// Also not tenant-scoped — a user's identity exists independently of any
// one organization. Lean queries (.lean()) are used for reads that only
// need plain data (e.g. checking "does this email exist") — skipping
// Mongoose document hydration is a small but real win on a hot path like login.
// A record without the field is at version 0.
const atVersion = (/** @type {number} */ version) => (version ? { credentialVersion: version } : { credentialVersion: { $in: [0, null] } });

module.exports = {
  // Repositories that take part in a transaction accept an optional { session }
  // last, and pass it to the query (lib/transaction.js). Without one they behave as before.
  /**
   * @param {{ email?: string | RegExp | undefined; name?: string | RegExp | undefined; passwordHash?: string | RegExp | undefined; emailVerifiedAt?: import("mongoose").DateQueryTypeCasting | null | undefined; createdAt?: import("mongoose").DateQueryTypeCasting | undefined; updatedAt?: import("mongoose").DateQueryTypeCasting | undefined; _id?: import("mongoose").ObjectIdQueryTypeCasting | undefined; }} data
   * @param {{ session?: import('mongoose').ClientSession }} param1
   */
  async create(data, { session } = {}) {
    const [user] = await User.create([data], { session });
    return user;
  },
  /**
   * @param {import("mongoose").Types.ObjectId} userId
   * @param {{ session?: any }} options
   */
  findById(userId, { session } = {}) {
    return User.findById(userId, null, { session });
  },
  // Display names only, for a set of ids (candidate name search lists names; nothing else is read).
  /**
   * @param {any[]} userIds
   */
  findNamesByIds(userIds) {
    return User.find({ _id: { $in: userIds } }, { name: 1 }).lean();
  },
  /**
   * @param {string} email
   */
  findByEmail(email) {
    return User.findOne({ email: email.toLowerCase() });
  },
  /**
   * @param {string} email
   */
  existsByEmail(email) {
    return User.exists({ email: email.toLowerCase() });
  },
  /**
   * @param {any} userId
   * @param {import("mongoose").UpdateQuery<{ email: string; name: string; passwordHash: string; emailVerifiedAt?: NativeDate | null | undefined; } & import("mongoose").DefaultTimestampProps> | undefined} updates
   * @param {{ session?: any }} param2
   */
  updateById(userId, updates, { session } = {}) {
    return User.findByIdAndUpdate(userId, updates, { returnDocument: 'after', session });
  },
  // Whatever is granted after a password check calls this inside its transaction: it writes the row (so it conflicts with a change
  // running at the same moment) and is false if the credentials are no longer the ones that were checked.
  /**
   * @param {any} userId
   * @param {number} version
   * @param {{ session?: any }} param2
   */
  async touchAtVersion(userId, version, { session } = {}) {
    const result = await User.updateOne({ _id: userId, ...atVersion(version) }, { $set: { lastGrantAt: new Date() } }, { session });
    return result.matchedCount === 1;
  },
  // The same, for a password change made with the old password: sets the new hash and raises the version, only at the version checked.
  /**
   * @param {any} userId
   * @param {number} version
   * @param {string} passwordHash
   * @param {{ session?: any }} param3
   */
  setPasswordAtVersion(userId, version, passwordHash, { session } = {}) {
    return User.findOneAndUpdate({ _id: userId, ...atVersion(version) }, { $set: { passwordHash }, $inc: { credentialVersion: 1 } }, { returnDocument: 'after', session });
  },
  // A reset link arrives at the account's own mailbox, so spending it also shows the mailbox is the owner's:
  // the address counts as verified from now on if it was not already. One pipeline update, so both land together.
  // $literal: a bcrypt hash starts with '$', which an aggregation expression would read as a field path.
  /**
   * @param {import("mongoose").Types.ObjectId} userId
   * @param {number} version
   * @param {string} passwordHash
   * @param {{ session?: import('mongoose').ClientSession }} param3
   */
  setPasswordAndConfirmMailbox(userId, version, passwordHash, { session } = {}) {
    return User.findOneAndUpdate({ _id: userId, ...atVersion(version) }, [{ $set: { passwordHash: { $literal: passwordHash }, emailVerifiedAt: { $ifNull: ['$emailVerifiedAt', '$$NOW'] }, credentialVersion: { $add: [{ $ifNull: ['$credentialVersion', 0] }, 1] } } }], { returnDocument: 'after', session, updatePipeline: true });
  },
  // Only when the address is still the one that was verified: a link for an old address verifies nothing.
  /**
   * @param {import("mongoose").Types.ObjectId} userId
   * @param {string} email
   */
  markEmailVerified(userId, email) {
    return User.findOneAndUpdate({ _id: userId, email: email.toLowerCase(), emailVerifiedAt: null }, { $set: { emailVerifiedAt: new Date() } }, { returnDocument: 'after' });
  },
  // The address is proven by the link that was sent to it, so it counts as verified from this moment.
  /**
   * @param {import("mongoose").Types.ObjectId} userId
   * @param {number} version
   * @param {string} email
   * @param {{ session?: import('mongoose').ClientSession }} param3
   */
  changeEmail(userId, version, email, { session } = {}) {
    return User.findOneAndUpdate({ _id: userId, ...atVersion(version) }, { $set: { email: email.toLowerCase(), emailVerifiedAt: new Date() }, $inc: { credentialVersion: 1 } }, { returnDocument: 'after', session });
  },
  /**
   * @param {import("mongoose").Types.ObjectId} userId
   * @param {{ session?: import('mongoose').ClientSession }} param1
   */
  deleteById(userId, { session } = {}) {
    return User.deleteOne({ _id: userId }, { session });
  },
};
