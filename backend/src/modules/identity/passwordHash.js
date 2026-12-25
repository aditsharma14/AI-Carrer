'use strict';
// The only place that hashes or checks a password. Native bcrypt does the work on libuv's thread pool, so
// the event loop keeps answering other requests (bcryptjs ran it on the main thread: 15 sign-ins at once
// held every other request for seconds; docs/evidence/quality/hash-bench.txt). The hashes are the same
// format ($2a/$2b, cost 12), so every stored hash still verifies.
//
// At most MAX_CONCURRENT hashes run at once; the rest wait in line. Without a limit, a burst of sign-ins
// would fill the thread pool and starve the other users of it (file reads, DNS, zlib).
const bcrypt = require('bcrypt');

const MAX_CONCURRENT = Math.max(1, Number(process.env.PASSWORD_HASH_CONCURRENCY) || 3);

let running = 0;
/** @type {Array<() => void>} */
const waiting = [];

/**
 * @template T
 * @param {() => Promise<T>} job
 * @returns {Promise<T>}
 */
async function limited(job) {
  if (running >= MAX_CONCURRENT) await new Promise((resolve) => waiting.push(() => resolve(undefined)));
  else running += 1;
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

module.exports = { hash, compare, MAX_CONCURRENT };
