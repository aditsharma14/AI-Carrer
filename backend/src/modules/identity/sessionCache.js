const env = require('../../config/env');

// Remembers, for a few seconds, that a session was seen active, so authenticate() does not
// read the Session collection on every request. Only "active" is cached, never "revoked".
// Every revoke in this process clears the cache at once; another API instance notices a
// revoke when its entry expires, so a revoked session's access token can still work there
// for at most SESSION_CACHE_TTL_MS (default 10 s; 0 turns the cache off, the test default).
const entries = new Map();
const MAX_ENTRIES = 10000;
let ttlMs = env.session.cacheTtlMs;

/** @param {*} sessionId */
const isKnownActive = (sessionId) => ttlMs > 0 && (entries.get(String(sessionId)) ?? 0) > Date.now();

/** @param {*} sessionId */
function markActive(sessionId) {
  if (ttlMs <= 0) return;
  if (entries.size >= MAX_ENTRIES) entries.clear();
  entries.set(String(sessionId), Date.now() + ttlMs);
}

const clear = () => entries.clear();

module.exports = { isKnownActive, markActive, clear, setTtlMs: (/** @type {number} */ value) => { ttlMs = value; entries.clear(); } };
