const bcrypt = require('bcryptjs');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const userRepository = require('./user.repository');
const sessionRepository = require('./session.repository');
const accountTokenService = require('./accountToken.service');
const accountMail = require('./accountMail');
const auditService = require('../audit/audit.service');

// Changing the sign-in email (P2-15). The address is what "forgot password" sends to, so whoever can change it owns the account.
//
//   request   needs the current password (a stolen session or an unlocked laptop is not enough). Nothing changes: a single-use link
//             goes to the NEW address, and the old address keeps signing in until it is opened. A new request replaces the old one.
//   confirm   the link is the proof that the new mailbox is theirs. The address switches (and counts as verified), every session
//             ends (a session that belonged to the old address must not outlive it), the OLD address is told, and it is audited.
const INVALID_LINK = 'This link is invalid or has expired. Request the change again.';
const invalidLink = () => new ApiError(400, 'INVALID_TOKEN', INVALID_LINK);

/**
 * @param {any} userId
 * @param {{ newEmail: string, currentPassword: string }} input
 */
async function requestEmailChange(userId, { newEmail, currentPassword }, { mail = accountMail } = {}) {
  const user = await userRepository.findById(userId);
  if (!user) throw ApiError.notFound('User');
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) throw ApiError.badRequest('Current password is incorrect');
  const email = newEmail.trim().toLowerCase();
  if (email === user.email) throw ApiError.badRequest('That is already your email address');
  if (await userRepository.findByEmail(email)) throw ApiError.conflict('Email already in use');
  if (await accountTokenService.overHourlyLimit(user._id, 'change_email')) {
    throw ApiError.tooManyRequests('You asked to change your email several times recently. Try again in an hour.');
  }
  const token = await accountTokenService.issue({ userId: user._id, purpose: 'change_email', email });
  await mail.sendEmailChangeConfirmation({ to: email, name: user.name, token });
  await auditService.record(null, user._id, 'auth.email_change_requested', { targetType: 'User', targetId: user._id });
  return { pending: true };
}

/**
 * @param {{ token: any }} param0
 */
async function confirmEmailChange({ token }, { mail = accountMail } = {}) {
  const spent = await accountTokenService.consume(token, 'change_email');
  if (!spent || !spent.email) throw invalidLink();
  const newEmail = spent.email;
  const before = await userRepository.findById(spent.userId);
  if (!before) throw invalidLink();
  await transaction.run(async (session) => {
    // The unique index decides a race for the address: the second writer gets a duplicate-key error (409).
    await userRepository.changeEmail(spent.userId, newEmail, { session });
    await sessionRepository.revokeAllForUser(spent.userId, { session });
    await accountTokenService.invalidateAllUnused(spent.userId, 'change_email', { session });
  });
  await auditService.record(null, spent.userId, 'auth.email_changed', { targetType: 'User', targetId: spent.userId });
  await mail.sendEmailChangedNotice({ to: before.email, name: before.name, newEmail });
  return { changed: true };
}

module.exports = { requestEmailChange, confirmEmailChange };
