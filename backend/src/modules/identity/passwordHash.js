'use strict';
// The only place that hashes or checks a password. Native bcrypt does the work on libuv's thread pool, so
// the event loop keeps answering other requests (bcryptjs ran it on the main thread: 15 sign-ins at once
// held every other request for seconds; docs/evidence/quality/hash-bench.txt). The hashes are the same
// format ($2a/$2b, cost 12), so every stored hash still verifies.
//
// At most MAX_CONCURRENT hashes run at once; the rest wait in line. Without a limit, a burst of sign-ins
// would fill the thread pool and starve the other users of it (file reads, DNS, zlib).
//
// The line is capped too (MAX_WAITING): a job that would be the one past the cap is refused at once with
// 503 and Retry-After, instead of waiting for minutes behind a flood and holding its request open. About
// 8 hashes a second finish, so the default of 24 waiting is a wait of roughly three seconds at worst.
//
// The last RESERVED places in that line are kept for sign-ins from a device that has signed in to that account before (the sign-in guard says
// which), and those go first. A flood from addresses and accounts nobody has seen fills only the other places, so the people who come back
// still get through. It is a share, not a guarantee: see docs/adr/0045.
const bcrypt = require('bcrypt');
const ApiError = require('../../lib/ApiError');

const MAX_CONCURRENT = Math.max(1, Number(process.env.PASSWORD_HASH_CONCURRENCY) || 3);

const MAX_WAITING = process.env.PASSWORD_HASH_QUEUE === undefined ? 24 : Math.max(0, Number(process.env.PASSWORD_HASH_QUEUE) || 0);
// places in the line that only returning devices may use: a third of it unless set (8 of 24), never more than the whole line
const RESERVED = Math.min(MAX_WAITING, process.env.PASSWORD_HASH_RESERVED === undefined ? Math.floor(MAX_WAITING / 3) : Math.max(0, Number(process.env.PASSWORD_HASH_RESERVED) || 0));
const RETRY_AFTER_SECONDS = 3;

let running = 0;
/** @type {Array<() => void>} */
const waiting = []; // strangers
/** @type {Array<() => void>} */
const waitingReturning = []; // devices that have signed in to this account before: served first

const inLine = () => waiting.length + waitingReturning.length;

/**
 * @template T
 * @param {() => Promise<T>} job
 * @param {boolean} returning
 * @param {() => boolean} [gone] true when the client has left: the job is then not started (checked on entry and again when its turn comes)
 * @returns {Promise<T>}
 */
async function limited(job, returning = false, gone = () => false) {
  if (gone()) throw ApiError.clientGone();
  if (running >= MAX_CONCURRENT) {
    // a stranger may use all but the reserved places; a returning device may use them all
    if (inLine() >= (returning ? MAX_WAITING : MAX_WAITING - RESERVED)) throw ApiError.busy(RETRY_AFTER_SECONDS);
    await new Promise((resolve) => (returning ? waitingReturning : waiting).push(() => resolve(undefined)));
  } else running += 1;
  try {
    if (gone()) throw ApiError.clientGone(); // left while waiting: do not spend a hash on nobody
    return await job();
  } finally {
    const next = waitingReturning.shift() || waiting.shift();
    if (next)
      next(); // hand the slot straight on, so running stays the same
    else running -= 1;
  }
}



/**
 * @param {string} password
 * @param {number} cost
 * @param {{ gone?: () => boolean }} [options]
 * @returns {Promise<string>}
 */
const hash = (password, cost, options = {}) => limited(() => bcrypt.hash(password, cost), false, options.gone);

/**
 * @param {string} password
 * @param {string} passwordHash
 * @param {{ returning?: boolean, gone?: () => boolean }} [options] gone: true when the client has left (no hash is started for nobody); returning: the sign-in guard saw this device sign in to this account before
 * @returns {Promise<boolean>}
 */
const compare = (password, passwordHash, options = {}) => limited(() => bcrypt.compare(password, passwordHash), Boolean(options.returning), options.gone);

module.exports = { hash, compare, MAX_CONCURRENT, MAX_WAITING, RESERVED };
