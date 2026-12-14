const env = require('../../config/env');

// A short-lived, per-process cache of a user's active memberships, so tenant resolution
// does not query MongoDB (and populate the organization) on every request (AUTH-04).
// Keyed by user id: an access token belongs to exactly one user, and keying by user lets
// a membership change drop the entry at once instead of waiting for the token to expire.
//
// Staleness is bounded two ways: the TTL (TENANT_CACHE_TTL_MS, default 10 s; 0 turns the
// cache off, which is also the default under test), and invalidate(), which the
// membership repository calls on every write in this process. Another API instance learns
// of a change only when its entry expires, so a removed member keeps access to that
// instance for at most the TTL.
const entries = new Map();
const MAX_ENTRIES = 5000;
let ttlMs = env.tenant.cacheTtlMs;

/** @param {*} userId @param {() => Promise<any>} load */
async function getOrLoad(userId, load) {
  if (ttlMs <= 0) return load();
  const key = String(userId);
  const hit = entries.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;

  const value = await load();
  if (entries.size >= MAX_ENTRIES) entries.clear(); // simple bound; the cache is only an optimisation
  entries.set(key, { value, expires: Date.now() + ttlMs });
  return value;
}

function invalidate() {
  entries.clear();
}

module.exports = { getOrLoad, invalidate, setTtlMs: (/** @type {number} */ value) => { ttlMs = value; entries.clear(); } };
