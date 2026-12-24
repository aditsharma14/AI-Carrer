// Access token lives in memory only (never localStorage) — see
// docs/ARCHITECTURE.md §11.1: an XSS payload reading localStorage needs no
// further exploit, while an in-memory value requires the script to run while
// it's still in scope. The refresh token is an httpOnly cookie the JS layer
// never touches at all.
/** @type {any} */
/** @type {any} */
let accessToken = null;

export function getAccessToken() {
  return accessToken;
}

export function setAccessToken(/** @type {any} */ token) {
  accessToken = token;
}

export function clearAccessToken() {
  accessToken = null;
}

// Not a secret and not a token: only "this browser has signed in here before", so the page asks the server whether the session is still
// there (POST /auth/refresh) only when it can be. A first-time visitor's browser console stays quiet instead of showing a 401 (P2-19).
const HINT = 'sessionHint';

export function hasSessionHint() {
  try {
    return localStorage.getItem(HINT) === '1';
  } catch {
    return true; // storage blocked: ask the server, as before
  }
}

export function setSessionHint() {
  try {
    localStorage.setItem(HINT, '1');
  } catch {
    // storage blocked: nothing to remember
  }
}

export function clearSessionHint() {
  try {
    localStorage.removeItem(HINT);
  } catch {
    // storage blocked
  }
}
