const env = require('../../config/env');
const { isGone } = require('../../lib/atAnswer');
const accountRecoveryService = require('./accountRecovery.service');
const accountDataService = require('./accountData.service');
const emailChangeService = require('./emailChange.service');
const { vouchForAddress } = require('./signInGuard');

// One answer for every forgot-password request, whatever the address.
const FORGOT_PASSWORD_ANSWER = { message: 'If an account exists for that email, a reset link has been sent.' };

async function forgotPassword(/** @type {any} */ req, /** @type {any} */ res) {
  await accountRecoveryService.requestPasswordReset(req.body.email);
  res.status(202).json(FORGOT_PASSWORD_ANSWER);
}

async function resetPassword(/** @type {any} */ req, /** @type {any} */ res) {
  const { email } = await accountRecoveryService.resetPassword(req.body, { gone: () => isGone(res) });
  await vouchForAddress(email, req.ip || '');
  res.status(200).json({ message: 'Your password has been changed. Sign in with the new password.' });
}

async function verifyEmail(/** @type {any} */ req, /** @type {any} */ res) {
  res.status(200).json(await accountRecoveryService.verifyEmail(req.body));
}

async function resendVerification(/** @type {any} */ req, /** @type {any} */ res) {
  const result = await accountRecoveryService.requestEmailVerification(req.user.id);
  res.status(202).json(result);
}

async function exportAccount(/** @type {any} */ req, /** @type {any} */ res) {
  const document = await accountDataService.exportAccount(req.user.id, req.body.password);
  res.set('Content-Disposition', 'attachment; filename="account-export.json"');
  res.status(200).json(document);
}

async function deleteAccount(/** @type {any} */ req, /** @type {any} */ res) {
  const result = await accountDataService.deleteAccount(req.user.id, req.body.password);
  // Same flags the cookie was set with, or the browser keeps it (identity.controller.js).
  res.clearCookie('refreshToken', { httpOnly: true, secure: env.nodeEnv === 'production', sameSite: env.cookie.sameSite, path: env.cookie.path });
  res.status(200).json(result);
}

async function requestEmailChange(/** @type {any} */ req, /** @type {any} */ res) {
  await emailChangeService.requestEmailChange(req.user.id, req.body);
  res.status(202).json({ message: 'We sent a link to the new address. Your email stays as it is until you open it.' });
}

async function confirmEmailChange(/** @type {any} */ req, /** @type {any} */ res) {
  await emailChangeService.confirmEmailChange(req.body);
  res.status(200).json({ message: 'Your email address was changed. Sign in with the new address.' });
}

module.exports = { requestEmailChange, confirmEmailChange, forgotPassword, resetPassword, verifyEmail, resendVerification, exportAccount, deleteAccount };
