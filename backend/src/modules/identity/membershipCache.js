const env = require('../../config/env');

// A short-lived, per-process cache of a user's active memberships, so tenant resolution
// does not query MongoDB (and populate the organization) on every request (AUTH-04).
// Keyed by user id: an access token belongs to exactly one user, and keying by user lets
// a membership change drop the entry at once instead of waiting for the token to expire.
//
// Staleness is bounded two ways: the TTL (TENANT_CACHE_TTL_MS, default 10 s; 0 turns the
// cache off, which is also the default under test), and invalidate(), which every service
// that writes a membership calls AFTER its transaction has ended, through clearAfter()
// (ADR 0041). Clearing before the commit leaves a gap in which a request reads the old,
// still committed row and caches it again. Another API instance learns of a change only
// when its entry expires, so a removed member keeps access to that instance for at most
// the TTL.
const entries = new Map();
const MAX_ENTRIES = 5000;
let ttlMs = env.tenant.cacheTtlMs;
// Bumped by every invalidation. A load that began under an older generation read the data before the write that
// invalidated, so it may still return its value to its own caller but must not store it.
let generation = 0;

/** @param {*} userId @param {() => Promise<any>} load */
async function getOrLoad(userId, load) {
  if (ttlMs <= 0) return load();
  const key = String(userId);
  const hit = entries.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  const startedIn = generation;
  const value = await load();
  if (startedIn !== generation) return value; // an invalidation happened while this was loading
  if (entries.size >= MAX_ENTRIES) entries.clear(); // simple bound; the cache is only an optimisation
  entries.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

function invalidate() {
  generation += 1;
  entries.clear();
}

/**
 * Runs `work` (a membership write, usually a whole transaction) and clears the cache once it has ended, in a finally block: an error,
 * or a commit whose result is unknown, may still have changed the data.
 * @template T
 * @param {() => Promise<T>} work
 * @returns {Promise<T>}
 */
async function clearAfter(work) {
  try {
    return await work();
  } finally {
    invalidate();
  }
}

module.exports = { getOrLoad, invalidate, clearAfter, setTtlMs: (/** @type {number} */ value) => { ttlMs = value; invalidate(); } };
