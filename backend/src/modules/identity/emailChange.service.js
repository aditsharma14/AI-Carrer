const bcrypt = require('./passwordHash');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const userRepository = require('./user.repository');
const credentials = require('./credentials');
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
  // The link is written in a transaction that requires the credentials to still be the ones just checked (see credentials.stillAsChecked).
  const token = await transaction.run(async (session) => {
    if (!(await credentials.stillAsChecked(user, { session }))) return null;
    return accountTokenService.issue({ userId: user._id, purpose: 'change_email', email, credentialVersion: credentials.versionOf(user) }, { session });
  });
  if (!token) throw ApiError.badRequest('Current password is incorrect');
  await mail.sendEmailChangeConfirmation({ to: email, name: user.name, token });
  await auditService.record(null, user._id, 'auth.email_change_requested', { targetType: 'User', targetId: user._id });
  return { pending: true };
}

/**
 * @param {{ token: any }} param0
 */
async function confirmEmailChange({ token }, { mail = accountMail } = {}) {
  if (!accountTokenService.parse(token)) throw invalidLink();
  // The link is spent in the same transaction that switches the address and ends every session and every other link.
  const result = await transaction.run(async (session) => {
    const spent = await accountTokenService.consume(token, 'change_email', { session });
    if (!spent || !spent.email) return null;
    const before = await userRepository.findById(spent.userId, { session });
    if (!before) return null;
    // The unique index decides a race for the address: the second writer gets a duplicate-key error (409).
    // Only if the person's credentials are still the ones the link was issued against.
    const changed = await userRepository.changeEmail(spent.userId, spent.credentialVersion || 0, spent.email, { session });
    if (!changed) return null;
    await credentials.endSessionsAndLinks(spent.userId, { session });
    return { userId: spent.userId, newEmail: spent.email, before };
  });
  if (!result) throw invalidLink();
  await auditService.record(null, result.userId, 'auth.email_changed', { targetType: 'User', targetId: result.userId });
  await mail.sendEmailChangedNotice({ to: result.before.email, name: result.before.name, newEmail: result.newEmail });
  return { changed: true };
}

module.exports = { requestEmailChange, confirmEmailChange };
