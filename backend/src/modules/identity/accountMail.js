const { errorMessage } = require('../../lib/errorMessage');
const env = require('../../config/env');
const logger = require('../../config/logger');
const emailTemplates = require('../../lib/emailTemplates');

// Queues the account emails (verify, reset, "password changed"). Like the invite email it goes through
// the email queue, so a request never waits for an SMTP server, and it NEVER throws: whether a message
// could be queued must not change what the caller is told (an unknown address and a mail outage look
// the same from outside), so a failure is logged and nothing more.
//
// The queued job carries the link, which holds a live token, so it is dropped from Redis as soon as it
// has been sent (removeOnComplete) and kept for an hour at most if sending failed.
const JOB_OPTIONS = { removeOnComplete: true, removeOnFail: { age: 3600 } };

/**
 * @param {any} data
 */
function defaultEnqueue(data) {
  const { enqueueJob, QUEUE_NAMES } = require('../../queue/queues');
  return enqueueJob(QUEUE_NAMES.EMAIL, 'send', data, JOB_OPTIONS);
}

const linkTo = (/** @type {string} */ path, /** @type {string | number | boolean} */ token) => `${env.clientOrigin}${path}#token=${encodeURIComponent(token)}`;

/**
 * @param {any} to
 * @param {{ subject: string; text: string; html: string; }} message
 * @param {{ (data: any): Promise<void>; (data: any): Promise<void>; (data: any): Promise<void>; (arg0: any): any; }} enqueue
 */
async function deliver(to, message, enqueue) {
  try {
    await enqueue({ to, ...message });
    return true;
  } catch (err) {
    logger.error('account email could not be queued', { error: errorMessage(err) });
    return false;
  }
}

/**
 * @param {{ to?: any, name?: any, token?: any }} param0
 */
const sendVerificationEmail = ({ to, name, token }, { enqueue = defaultEnqueue } = {}) =>
  deliver(to, emailTemplates.verifyEmail({ name, link: linkTo('/verify-email', token), hours: Math.round(env.accountTokens.verifyTtlMs / 3600000) }), enqueue);

/**
 * @param {{ to: string, name?: string, token: string }} param0
 */
const sendConfirmAddressEmail = ({ to, name, token }, { enqueue = defaultEnqueue } = {}) =>
  deliver(to, emailTemplates.confirmAddress({ name, link: linkTo('/reset-password', token), hours: Math.round(env.accountTokens.verifyTtlMs / 3600000) }), enqueue);

/**
 * @param {{ to?: any, name?: any, token?: any }} param0
 */
const sendPasswordResetEmail = ({ to, name, token }, { enqueue = defaultEnqueue } = {}) =>
  deliver(to, emailTemplates.passwordReset({ name, link: linkTo('/reset-password', token), minutes: Math.round(env.accountTokens.resetTtlMs / 60000) }), enqueue);

/**
 * @param {{ to?: any, name?: any }} param0
 */
const sendPasswordChangedEmail = ({ to, name }, { enqueue = defaultEnqueue } = {}) => deliver(to, emailTemplates.passwordChanged({ name }), enqueue);

/**
 * @param {{ to: string, name?: string }} param0
 */
const sendAlreadyRegisteredEmail = ({ to, name }, { enqueue = defaultEnqueue } = {}) =>
  deliver(to, emailTemplates.alreadyRegistered({ name, signInLink: `${env.clientOrigin}/login`, resetLink: `${env.clientOrigin}/forgot-password` }), enqueue);

/**
 * @param {{ to?: any, name?: any, token?: any }} param0
 */
const sendEmailChangeConfirmation = ({ to, name, token }, { enqueue = defaultEnqueue } = {}) =>
  deliver(to, emailTemplates.emailChangeConfirm({ name, link: linkTo('/confirm-email-change', token), hours: Math.round(env.accountTokens.verifyTtlMs / 3600000) }), enqueue);

/**
 * @param {{ to?: any, name?: any, newEmail?: any }} param0
 */
const sendEmailChangedNotice = ({ to, name, newEmail }, { enqueue = defaultEnqueue } = {}) => deliver(to, emailTemplates.emailChanged({ name, newEmail }), enqueue);

module.exports = { sendVerificationEmail, sendConfirmAddressEmail, sendPasswordResetEmail, sendPasswordChangedEmail, sendAlreadyRegisteredEmail, sendEmailChangeConfirmation, sendEmailChangedNotice, linkTo };
