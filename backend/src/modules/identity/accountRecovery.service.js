const { errorMessage } = require('../../lib/errorMessage');
const bcrypt = require('bcryptjs');
const env = require('../../config/env');
const logger = require('../../config/logger');
const ApiError = require('../../lib/ApiError');
const { withFloor } = require('../../lib/responseFloor');
const transaction = require('../../lib/transaction');
const userRepository = require('./user.repository');
const sessionRepository = require('./session.repository');
const accountTokenService = require('./accountToken.service');
const accountMail = require('./accountMail');
const auditService = require('../audit/audit.service');
const orgInviteService = require('./orgInvite.service');

// Email verification and password reset (AUTH-01).
//
//   forgot password   always answers the same, whether or not the address has an account (AUTH-02):
//                     same status, same body, same time (a response floor), and the per-person
//                     hourly limit is applied silently.
//   reset password    spends a single-use token, sets the password, ends every session.
//   verify email      spends a single-use token for the address it was sent to.
//
// Nothing here logs a token or a link. The only copy of a token outside the email is its sha256.
const BCRYPT_COST = 12;
const INVALID_LINK = 'This link is invalid or has expired. Request a new one.';
const invalidLink = () => new ApiError(400, 'INVALID_TOKEN', INVALID_LINK);

/**
 * @param {any} email
 */
async function requestPasswordReset(email, { mail = accountMail } = {}) {
  await withFloor(env.accountTokens.responseFloorMs, async () => {
    try {
      const user = await userRepository.findByEmail(email);
      if (!user) return;
      if (await accountTokenService.overHourlyLimit(user._id, 'reset_password')) {
        logger.warn('password reset not sent: hourly limit reached', { userId: String(user._id) });
        return;
      }
      const token = await accountTokenService.issue({ userId: user._id, purpose: 'reset_password' });
      await mail.sendPasswordResetEmail({ to: user.email, name: user.name, token });
      await auditService.record(null, user._id, 'auth.password_reset_requested', { targetType: 'User', targetId: user._id });
    } catch (err) {
      // The caller is told the same thing whatever happened here.
      logger.error('password reset request failed', { error: errorMessage(err) });
    }
  });
}

/**
 * @param {{ token?: any, password?: any }} param0
 */
async function resetPassword({ token, password }, { mail = accountMail } = {}) {
  const spent = await accountTokenService.consume(token, 'reset_password');
  if (!spent) throw invalidLink();

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  // The new password, the end of every session and the end of any other reset link commit together:
  // a reset that changed the password but left an old session signed in would defeat its purpose.
  const user = await transaction.run(async (session) => {
    const updated = await userRepository.setPasswordAndConfirmMailbox(spent.userId, passwordHash, { session });
    if (!updated) return null;
    await sessionRepository.revokeAllForUser(spent.userId, { session });
    await accountTokenService.invalidateAllUnused(spent.userId, 'reset_password', { session });
    return updated;
  });
  if (!user) throw invalidLink();

  await auditService.record(null, user._id, 'auth.password_reset', { targetType: 'User', targetId: user._id });
  await mail.sendPasswordChangedEmail({ to: user.email, name: user.name });
}

// Sends a fresh verification link to the signed-in person's own address.
/**
 * @param {any} userId
 */
async function requestEmailVerification(userId, { mail = accountMail } = {}) {
  const user = await userRepository.findById(userId);
  if (!user) throw ApiError.notFound('User');
  if (user.emailVerifiedAt) return { alreadyVerified: true };
  if (await accountTokenService.overHourlyLimit(user._id, 'verify_email')) {
    throw ApiError.tooManyRequests('A verification email was sent recently. Check your inbox, or try again in an hour.');
  }
  const token = await accountTokenService.issue({ userId: user._id, purpose: 'verify_email', email: user.email });
  await mail.sendVerificationEmail({ to: user.email, name: user.name, token });
  return { alreadyVerified: false };
}

// Called at signup and when the address changes; never throws (the account exists either way).
/**
 * @param {{ _id: any; email: any; name: any; }} user
 */
async function sendVerificationFor(user, { mail = accountMail } = {}) {
  try {
    const token = await accountTokenService.issue({ userId: user._id, purpose: 'verify_email', email: user.email });
    await mail.sendVerificationEmail({ to: user.email, name: user.name, token });
  } catch (err) {
    logger.error('verification email not sent', { userId: String(user._id), error: errorMessage(err) });
  }
}

/**
 * @param {{ token: any }} param0
 */
async function verifyEmail({ token }) {
  const spent = await accountTokenService.consume(token, 'verify_email');
  if (!spent || !spent.email) throw invalidLink();
  const user = await userRepository.markEmailVerified(spent.userId, spent.email);
  // Null when the address was changed after the link was sent (or was verified by another link first).
  if (!user) {
    const current = await userRepository.findById(spent.userId);
    if (current?.emailVerifiedAt && current.email === spent.email) return { verified: true };
    throw invalidLink();
  }
  await auditService.record(null, user._id, 'auth.email_verified', { targetType: 'User', targetId: user._id });
  // The address is proven, so invitations sent to it before they had an account become theirs to answer. A failure here must not undo
  // the verification; the invitations are handed over the next time they open their invitations.
  try {
    await orgInviteService.handOverPending(user);
  } catch (err) {
    logger.error('invitations were not handed over after verification', { userId: String(user._id), error: errorMessage(err) });
  }
  return { verified: true };
}

module.exports = { requestPasswordReset, resetPassword, requestEmailVerification, sendVerificationFor, verifyEmail };
