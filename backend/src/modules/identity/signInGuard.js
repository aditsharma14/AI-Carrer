'use strict';
const crypto = require('node:crypto');
const { ipKeyGenerator } = require('express-rate-limit');
const ApiError = require('../../lib/ApiError');
const logger = require('../../config/logger');
const { errorMessage } = require('../../lib/errorMessage');

// Limits on guessing ONE account's password, checked BEFORE the password is hashed. The limit per address (middleware/rateLimit) cannot see
// this: 120 wrong passwords for one account from 120 addresses are 120 different addresses, each within its limit.
//
// Two counters, in Redis so every API instance shares them, each over a fixed 15 minutes that starts at its first attempt:
//   pair     this account + this address:   PAIR_MAX wrong passwords, then that address is refused for that account.
//   account  this account, any address:     ACCOUNT_MAX wrong passwords, then addresses that have not signed in to it before are refused.
// An address "has signed in before" when a correct password for this account came from it in the last KNOWN_DAYS. The owner on their usual
// address is therefore never locked out by strangers; a stranger can lock out only the owner's NEW addresses, and only until the window ends.
// Refused attempts are not hashed, not counted twice, and do not extend the window. The answer is the same for an account that does not
// exist (the key is made from the typed address either way), so the limit tells nobody which accounts exist. docs/adr/ has the trade-off.
//
// Failing open: if Redis cannot be reached the attempt goes through, as the rate limiter does (a limiter must not be the reason sign-in is down).
const WINDOW_MS = 15 * 60 * 1000;
const KNOWN_MS = 30 * 24 * 60 * 60 * 1000;
const limit = (/** @type {string} */ own, /** @type {number} */ fallback) => Number(process.env[own]) || Number(process.env.RATE_LIMIT_AUTH_MAX) || fallback;
const PAIR_MAX = () => limit('RATE_LIMIT_ACCOUNT_IP_MAX', 5);
const ACCOUNT_MAX = () => limit('RATE_LIMIT_ACCOUNT_MAX', 10);

// Decides whether this attempt may go on and, if it may, counts it on both counters (one script, so concurrent attempts cannot all pass a
// check made before any is counted). A refused attempt is not counted: strangers' refused tries do not use up the owner's allowance.
// Returns { refused, retryAfterMs, known }.
const COUNT = `
local pair = tonumber(redis.call('GET', KEYS[1]) or '0')
local account = tonumber(redis.call('GET', KEYS[2]) or '0')
local known = redis.call('EXISTS', KEYS[3])
if pair >= tonumber(ARGV[2]) then return { 1, redis.call('PTTL', KEYS[1]), known } end
if account >= tonumber(ARGV[3]) and known == 0 then return { 1, redis.call('PTTL', KEYS[2]), known } end
for i = 1, 2 do
  local n = redis.call('INCR', KEYS[i])
  if n == 1 or redis.call('PTTL', KEYS[i]) < 0 then redis.call('PEXPIRE', KEYS[i], ARGV[1]) end
end
return { 0, 0, known }
`;
// Takes this attempt back off both counters (it was not a wrong password). A correct password also clears the address's count for this
// account (the person has shown they know it) and remembers the address; the account-wide count is only reduced by this one attempt.
const SETTLE = `
for i = 1, 2 do
  local n = tonumber(redis.call('GET', KEYS[i]) or '0')
  if n > 0 then redis.call('DECR', KEYS[i]) end
end
if ARGV[1] == '1' then
  redis.call('DEL', KEYS[1])
  redis.call('SET', KEYS[3], '1', 'PX', ARGV[2])
end
return 1
`;

// A reset link that worked proves the person controls the mailbox. From the address that spent it, the account's count is cleared and the
// address is remembered as theirs, so the new password works at once, also when the account-wide limit has been reached. Nothing else is
// cleared: the account-wide count stays, and every other address is still treated as a stranger's.
const VOUCH = `
redis.call('DEL', KEYS[1])
redis.call('SET', KEYS[3], '1', 'PX', ARGV[1])
return 1
`;

const digest = (/** @type {string} */ text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);

/**
 * @param {string} email
 * @param {string} address
 */
function keysFor(email, address) {
  const account = digest(String(email).trim().toLowerCase());
  const ip = digest(ipKeyGenerator(address || ''));
  return [`signin:pair:${account}:${ip}`, `signin:account:${account}`, `signin:known:${account}:${ip}`];
}

const { whenAnswered, isGone } = require('../../lib/atAnswer');
const redis = () => require('../../config/redis').cacheConnection;

/**
 * Counts one sign-in attempt. Throws 429 (with Retry-After) when it is not allowed; otherwise returns what the caller needs afterwards.
 * @param {string} email
 * @param {string} address
 * @returns {Promise<{ known: boolean, settle: (outcome: 'wrong' | 'correct' | 'other') => Promise<void> }>}
 */
async function attempt(email, address) {
  const keys = keysFor(email, address);
  /** @type {unknown[]} */
  let verdict;
  try {
    verdict = await redis().eval(COUNT, keys.length, ...keys, String(WINDOW_MS), String(PAIR_MAX()), String(ACCOUNT_MAX()));
  } catch (error) {
    logger.warn('sign-in guard unavailable; letting the attempt through', { error: errorMessage(error) });
    return { known: false, settle: async () => {} };
  }
  const [refused, retryAfterMs, known] = verdict.map(Number);
  if (refused) {
    const error = ApiError.tooManyRequests('Too many sign-in attempts. Try again later, or reset the password.');
    error.retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
    throw error;
  }
  return {
    known: known === 1,
    settle: async (outcome) => {
      if (outcome === 'wrong') return; // stays counted
      try {
        await redis().eval(SETTLE, keys.length, ...keys, outcome === 'correct' ? '1' : '0', String(KNOWN_MS));
      } catch (error) {
        logger.warn('sign-in guard could not settle an attempt', { error: errorMessage(error) });
      }
    },
  };
}

/**
 * @param {string} email the account whose mailbox was just proven
 * @param {string} address where the person is now
 */
async function vouchForAddress(email, address) {
  const keys = keysFor(email, address);
  try {
    await redis().eval(VOUCH, keys.length, ...keys, String(KNOWN_MS));
  } catch (error) {
    logger.warn('sign-in guard could not record a reset', { error: errorMessage(error) });
  }
}

/**
 * The route's middleware: runs after the body is validated, before the password is looked at.
 * @param {import('express').Request & { signIn?: { known: boolean } }} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
async function signInGuard(req, res, next) {
  try {
    const { known, settle } = await attempt(req.body.email, req.ip || '');
    req.signIn = { known };
    if (isGone(res)) {
      // The client left while the attempt was being counted: no password is looked at for nobody, and the attempt is given back
      // (nothing was learned from it). Otherwise a flood that hangs up would use up the allowance of the real owner of the account.
      await settle('other');
      return;
    }
    // On the answer the request really gets, also when the client has left before it was ready ('finish' never fires for a client that
    // is gone, so a correct password whose connection was lost would stay counted as a wrong one).
    whenAnswered(res, () => {
      settle(res.statusCode === 200 ? 'correct' : res.statusCode === 401 ? 'wrong' : 'other');
    });
    next();
  } catch (error) {
    next(error);
  }
}

module.exports = { signInGuard, attempt, keysFor, vouchForAddress };
