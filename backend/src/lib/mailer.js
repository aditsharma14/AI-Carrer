const nodemailer = require('nodemailer');
const { resilient } = require('./resilience');
const env = require('../config/env');
const logger = require('../config/logger');

// Sends one email. Two providers, chosen by EMAIL_PROVIDER:
//   log   (default) nothing leaves the process; the send is logged with the
//         recipient MASKED and without the body, so local development and tests
//         never email anyone and no link or token lands in a log
//   dev   development and tests only (refused in production by config/env.js):
//         nothing leaves the process, the WHOLE message is logged and kept in an
//         in-memory outbox, so a developer can open the reset link and a test can read it
//   smtp  real delivery through any SMTP service (Resend, SES, Postmark,
//         Mailgun...) using SMTP_URL, e.g. smtps://user:pass@smtp.example.com:465
//
// The transport interface is nodemailer's: an object with sendMail({ from, to, subject, text,
// html }) that resolves to { messageId }. Email bodies can carry sign-in, invite or reset
// links, so in 'log' and 'smtp' mode they are never logged.
const OUTBOX_LIMIT = 100;
/**
 * @type {any[]}
 */
const outbox = [];
let devCounter = 0;
const devTransport = {
  /**
   * @param {{ to: any; subject: any; text: any; }} message
   */
  async sendMail(message) {
    devCounter += 1;
    const messageId = `dev-${devCounter}`;
    outbox.push({ messageId, at: new Date().toISOString(), ...message });
    if (outbox.length > OUTBOX_LIMIT) outbox.shift();
    logger.info('email (dev transport: not sent; the whole message follows)', { messageId, to: message.to, subject: message.subject, text: message.text });
    return { messageId };
  },
};

// What the dev transport has "sent", newest last. A test reads it; clear() empties it.
const devOutbox = { messages: () => outbox.map((m) => ({ ...m })), clear: () => { outbox.length = 0; } };

/**
 * @type {nodemailer.Mail<nodemailer.SMTPSentMessageInfo, nodemailer.SMTPTransportOptions> | null}
 */
let cachedTransport = null;
function getTransport() {
  if (env.email.provider === 'dev') return devTransport;
  if (env.email.provider !== 'smtp') return null;
  if (!cachedTransport) {
    if (!env.email.smtpUrl) throw new Error('EMAIL_PROVIDER=smtp requires SMTP_URL');
    cachedTransport = nodemailer.createTransport(env.email.smtpUrl);
  }
  return cachedTransport;
}

// "jane.doe@example.com" -> "j***@example.com"
/**
 * @param {any} address
 */
function maskEmail(address) {
  const [local = '', domain = ''] = String(address).split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

const breakers = new WeakMap(); // one breaker per transport: a test's fake transport never shares state with the real one
/**
 * @param {object} transport
 */
function smtpCall(transport) {
  if (!breakers.has(transport)) breakers.set(transport, resilient((/** @type {any} */ message) => /** @type {any} */ (transport).sendMail(message), { timeoutMs: 15_000, retries: 0, breaker: { threshold: 5, cooldownMs: 30_000 }, bulkhead: 10 }));
  return breakers.get(transport);
}

// `transport` is injectable so tests can capture the message instead of sending.
/**
 * @param {{ to?: any, subject?: any, text?: any, html?: any }} param0
 */
async function sendEmail({ to, subject, text, html }, { transport = getTransport() } = {}) {
  if (!transport) {
    logger.info('email (log mode, not sent)', { to: maskEmail(to), subject });
    return { delivered: false };
  }

  // Timeout and breaker (lib/resilience.js): a dead SMTP server fails fast instead of holding a worker slot for the socket timeout. No retries
  // here: the email queue already retries a failed job, and retrying at both layers would multiply the attempts.
  const info = await smtpCall(transport)({ from: env.email.from, to, subject, text, html });
  logger.info('email sent', { to: maskEmail(to), subject, messageId: info.messageId });
  return { delivered: true, messageId: info.messageId };
}

module.exports = { sendEmail, maskEmail, devOutbox, devTransport };
