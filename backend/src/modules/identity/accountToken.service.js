const crypto = require('crypto');
const mongoose = require('mongoose');
const env = require('../../config/env');
const accountTokenRepository = require('./accountToken.repository');

// Issues and spends the tokens behind the verify-email and reset-password links.
//
// A token is  <userId>.<secret>  where the secret is 32 random bytes (base64url). Only sha256(secret)
// is stored. Naming the user inside the token is not a secret: it makes a token presented for the
// wrong person fail on its own, and it lets the lookup use the (userId, purpose) index.
const SECRET_BYTES = 32;
const SECRET_LENGTH = 43; // base64url of 32 bytes, no padding

const hash = (/** @type {string | NodeJS.ArrayBufferView<ArrayBufferLike>} */ secret) => crypto.createHash('sha256').update(secret).digest('hex');
const ttlFor = (/** @type {string} */ purpose) => (purpose === 'reset_password' ? env.accountTokens.resetTtlMs : env.accountTokens.verifyTtlMs);

/**
 * @param {{ userId?: any, purpose?: any, email?: any, credentialVersion?: number, ttlMs?: number }} param0
 * @param {{ session?: any }} param1
 */
async function issue({ userId, purpose, email = null, credentialVersion = 0, ttlMs }, { session } = {}) {
  const secret = crypto.randomBytes(SECRET_BYTES).toString('base64url');
  await accountTokenRepository.invalidateUnused(userId, purpose, { session });
  await accountTokenRepository.create({ userId, purpose, tokenHash: hash(secret), email, credentialVersion, expiresAt: new Date(Date.now() + (ttlMs ?? ttlFor(purpose))) }, { session });
  return `${userId}.${secret}`;
}

// Splits and checks the shape only; whether the token is real is the database's answer.
/**
 * @param {string | string[]} token
 */
function parse(token) {
  if (typeof token !== 'string' || token.length > 200) return null;
  const dot = token.indexOf('.');
  if (dot < 1) return null;
  const userId = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!mongoose.isValidObjectId(userId) || String(new mongoose.Types.ObjectId(userId)) !== userId) return null;
  if (secret.length !== SECRET_LENGTH || !/^[A-Za-z0-9_-]+$/.test(secret)) return null;
  return { userId, secret };
}

// The spent token's row, or null for a token that is malformed, unknown, tampered with, already used
// or expired. The caller cannot tell which, and neither can the person who sent it.
/**
 * @param {any} token
 * @param {any} purpose
 * @param {{ session?: any }} param2
 */
async function consume(token, purpose, { session } = {}) {
  const parsed = parse(token);
  if (!parsed) return null;
  return accountTokenRepository.consume({ userId: parsed.userId, purpose, tokenHash: hash(parsed.secret) }, { session });
}

const invalidateAllUnused = (/** @type {any} */ userId, /** @type {any} */ purpose, /** @type {{} | undefined} */ options) => accountTokenRepository.invalidateUnused(userId, purpose, options);

// Has this person already been sent the maximum number of tokens of this kind this hour?
/**
 * @param {any} userId
 * @param {any} purpose
 */
async function overHourlyLimit(userId, purpose) {
  const since = new Date(Date.now() - 60 * 60 * 1000);
  return (await accountTokenRepository.countSince(userId, purpose, since)) >= env.accountTokens.maxPerHour;
}

module.exports = { issue, consume, parse, overHourlyLimit, invalidateAllUnused, hash };
