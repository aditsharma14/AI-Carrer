const crypto = require('crypto');
const { errorMessage } = require('../../lib/errorMessage');
const bcrypt = require('./passwordHash');
const env = require('../../config/env');
const logger = require('../../config/logger');
const ApiError = require('../../lib/ApiError');
const { withFloor } = require('../../lib/responseFloor');
const transaction = require('../../lib/transaction');
const userRepository = require('./user.repository');
const credentials = require('./credentials');
const accountTokenService = require('./accountToken.service');
const accountMail = require('./accountMail');
const auditService = require('../audit/audit.service');
const orgInviteService = require('./orgInvite.service');

// Email verification and password reset.
//
//   forgot password   always answers the same, whether or not the address has an account:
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
      const token = await accountTokenService.issue({ userId: user._id, purpose: 'reset_password', credentialVersion: credentials.versionOf(user) });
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
 * @param {{ mail?: typeof accountMail, gone?: () => boolean }} [options] gone: true when the client has left (no hash is started for nobody)
 */
async function resetPassword({ token, password }, { mail = accountMail, gone } = {}) {
  if (!accountTokenService.parse(token)) throw invalidLink();
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST, { gone });
  // Spending the link, the new password, and the end of every session and every other link commit together: a link that was spent
  // but whose change failed, or a change that left an old session or an old link alive, would each defeat the reset.
  const user = await transaction.run(async (session) => {
    const spent = await accountTokenService.consume(token, 'reset_password', { session });
    if (!spent) return null;
    // Only if the person's credentials are still the ones the link was issued against.
    const updated = await userRepository.setPasswordAndConfirmMailbox(spent.userId, spent.credentialVersion || 0, passwordHash, { session });
    if (updated) await credentials.endSessionsAndLinks(spent.userId, { session });
    return updated;
  });
  if (!user) throw invalidLink();

  await auditService.record(null, user._id, 'auth.password_reset', { targetType: 'User', targetId: user._id });
  await mail.sendPasswordChangedEmail({ to: user.email, name: user.name });
  return { email: user.email };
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

// A stranger typed an address that already has an account into the sign-up form. The form answers as it does for a new address; the owner is
// told here, at most once an hour per address (the form must not become a way to fill someone's inbox). Never throws.
/**
 * @param {string} email
 */
async function noticeKnownAddress(email, { mail = accountMail } = {}) {
  try {
    const user = await userRepository.findByEmail(email);
    if (!user) return;
    const key = `signup-notice:${crypto.createHash('sha256').update(user.email).digest('hex')}`;
    const first = await require('../../config/redis').cacheConnection.set(key, '1', 'EX', 3600, 'NX').then((/** @type {string | null} */ r) => r === 'OK', () => true); // Redis down: send
    if (first) await mail.sendAlreadyRegisteredEmail({ to: user.email, name: user.name });
  } catch (err) {
    logger.error('known-address notice not sent', { error: errorMessage(err) });
  }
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

// The sign-up mail while real email is connected (ADR 0047): a link that confirms the address by letting its owner CHOOSE the password. The
// password typed into the form is never what opens the account: whoever typed it may not be the owner. Never throws.
/**
 * @param {{ _id: import('mongoose').Types.ObjectId; email: string; name: string; }} user
 */
async function sendConfirmAddressFor(user, { mail = accountMail } = {}) {
  try {
    const stored = await userRepository.findById(user._id);
    const token = await accountTokenService.issue({ userId: user._id, purpose: 'reset_password', credentialVersion: stored ? credentials.versionOf(stored) : 0, ttlMs: env.accountTokens.verifyTtlMs });
    await mail.sendConfirmAddressEmail({ to: user.email, name: user.name, token });
  } catch (err) {
    logger.error('confirmation email not sent', { userId: String(user._id), error: errorMessage(err) });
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

module.exports = { noticeKnownAddress, requestPasswordReset, resetPassword, requestEmailVerification, sendConfirmAddressFor, sendVerificationFor, verifyEmail };
