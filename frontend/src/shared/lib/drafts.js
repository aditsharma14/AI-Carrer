// Text typed into a form, kept on this device so a reload, a removed membership or an ended session does not lose it (P2-06, P2-07).
// Stored per person (the key holds the user id) and removed when that person signs out, so the next person on a shared computer never sees
// it. Only text a person typed for a job posting: never a password or anything else secret.
const PREFIX = 'draft:';
const keyOf = (/** @type {string} */ userId, /** @type {string} */ name) =>
  `${PREFIX}${userId}:${name}`;

export function loadDraft(/** @type {any} */ userId, /** @type {string} */ name) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(keyOf(userId, name));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null; // storage unavailable or a damaged value: no draft
  }
}

export function saveDraft(
  /** @type {any} */ userId,
  /** @type {string} */ name,
  /** @type {any} */ value
) {
  if (!userId) return;
  try {
    localStorage.setItem(keyOf(userId, name), JSON.stringify(value));
  } catch {
    // storage full or blocked: the form still works, it just cannot be restored
  }
}

export function clearDraft(/** @type {any} */ userId, /** @type {string} */ name) {
  if (userId) localStorage.removeItem(keyOf(userId, name));
}

/** Everything kept for this person. */
export function clearDraftsOf(/** @type {any} */ userId) {
  if (!userId) return;
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(`${PREFIX}${userId}:`)) localStorage.removeItem(key);
  }
}
