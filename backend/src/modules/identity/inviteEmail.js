const { errorMessage } = require('../../lib/errorMessage');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { orgInvite, orgInviteSignup } = require('../../lib/emailTemplates');

// Queues the "you were invited" email. Kept out of identity.service.js so the
// service stays free of queue plumbing, and so this is testable without Redis:
// the real queue is required only when no `enqueue` is injected.
/**
 * @param {any} data
 */
function defaultEnqueue(data) {
  const { enqueueJob, QUEUE_NAMES } = require('../../queue/queues');
  // A signup invitation carries a live token in its link, so (like the account emails) the queued job is dropped as soon as it is sent.
  const options = data.carriesToken ? { removeOnComplete: true, removeOnFail: { age: 3600 } } : undefined;
  const { carriesToken: _flag, ...message } = data;
  return enqueueJob(QUEUE_NAMES.EMAIL, 'send', message, options);
}

// Never throws: the membership has already been created, and a mail problem
// must not turn a successful invite into an error (or leave the inviter
// retrying an invite that already exists).
/**
 * @param {{ to?: any, inviterName?: any, orgName?: any, role?: any }} param0
 */
async function sendInviteEmail({ to, inviterName, orgName, role }, { enqueue = defaultEnqueue } = {}) {
  try {
    const message = orgInvite({ inviterName, orgName, role, loginUrl: `${env.clientOrigin}/login` });
    await enqueue({ to, ...message });
    return true;
  } catch (err) {
    logger.error('invite email could not be queued', { error: errorMessage(err) });
    return false;
  }
}

// The signup-link variant, for an address with no account (ADR 0037). Same rule: never throws.
/**
 * @param {{ to?: any, inviterName?: any, orgName?: any, role?: any, token?: any }} param0
 */
async function sendSignupInviteEmail({ to, inviterName, orgName, role, token }, { enqueue = defaultEnqueue } = {}) {
  try {
    const link = `${env.clientOrigin}/signup#invite=${encodeURIComponent(token)}`;
    const days = Math.max(1, Math.round(env.invites.ttlMs / (24 * 3600 * 1000)));
    await enqueue({ to, ...orgInviteSignup({ inviterName, orgName, role, link, days }), carriesToken: true });
    return true;
  } catch (err) {
    logger.error('signup invite email could not be queued', { error: errorMessage(err) });
    return false;
  }
}

module.exports = { sendInviteEmail, sendSignupInviteEmail };
