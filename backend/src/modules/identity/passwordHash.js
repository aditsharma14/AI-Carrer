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
const bcrypt = require('bcrypt');
const ApiError = require('../../lib/ApiError');

const MAX_CONCURRENT = Math.max(1, Number(process.env.PASSWORD_HASH_CONCURRENCY) || 3);

const MAX_WAITING = process.env.PASSWORD_HASH_QUEUE === undefined ? 24 : Math.max(0, Number(process.env.PASSWORD_HASH_QUEUE) || 0);
const RETRY_AFTER_SECONDS = 3;

let running = 0;
/** @type {Array<() => void>} */
const waiting = [];

/**
 * @template T
 * @param {() => Promise<T>} job
 * @returns {Promise<T>}
 */
async function limited(job) {
  if (running >= MAX_CONCURRENT) {
    if (waiting.length >= MAX_WAITING) throw ApiError.busy(RETRY_AFTER_SECONDS);
    await new Promise((resolve) => waiting.push(() => resolve(undefined)));
  } else running += 1;
  try {
    return await job();
  } finally {
    const next = waiting.shift();
    if (next)
      next(); // hand the slot straight on, so `running` stays the same
    else running -= 1;
  }
}

/**
 * @param {string} password
 * @param {number} cost
 * @returns {Promise<string>}
 */
const hash = (password, cost) => limited(() => bcrypt.hash(password, cost));

/**
 * @param {string} password
 * @param {string} passwordHash
 * @returns {Promise<boolean>}
 */
const compare = (password, passwordHash) => limited(() => bcrypt.compare(password, passwordHash));

module.exports = { hash, compare, MAX_CONCURRENT, MAX_WAITING };
