// One message per backend error code (backend/src/lib/errorCodes.json), so a screen never shows raw server text or a bare
// "Request failed with status code 500". The mapping test fails when the backend adds a code this file does not cover.
export const MESSAGES = {
  BAD_REQUEST: 'Some of the information is not valid. Check the form and try again.',
  INVALID_TOKEN: 'This link is not valid any more. Ask for a new one.',
  UNAUTHORIZED: 'Please sign in again.',
  FORBIDDEN: 'You do not have permission to do that.',
  REAUTH_FAILED: 'That password is not correct.',
  NOT_FOUND: 'We could not find what you asked for.',
  CONFLICT: 'That conflicts with something that already exists.',
  LAST_ADMIN: 'You are the only administrator. Make another member an administrator first.',
  STALE_EDIT:
    'This was changed by someone else after you opened it. Check what changed and try again.',
  DEMO_MODE: 'This is switched off in the public demo. Sign up for your own workspace to use it.',
  PAYLOAD_TOO_LARGE: 'That is too large to send.',
  IDEMPOTENCY_KEY_REUSED: 'That request was already used for something different. Try again.',
  RATE_LIMITED: 'Too many requests. Wait a moment and try again.',
  ORG_QUOTA_EXCEEDED:
    'Your organization has used its AI budget for this minute. Try again shortly.',
  ORG_BUSY: 'Your organization has several AI requests running. Try again in a moment.',
  INTERNAL: 'Something went wrong on our side. Try again.',
  SERVICE_UNAVAILABLE: 'The service is busy right now. Try again shortly.',
  AI_SERVICE_UNAVAILABLE:
    'This feature needs the AI service, which is unavailable. Try again shortly.',
  NETWORK_ERROR: 'Could not reach the server. Check your connection.',
  UNKNOWN: 'Something went wrong. Try again.',
};

// Prefer our own wording for a known code; fall back to the server message only for 4xx codes we do not know, never for 5xx.
export function messageFor(/** @type {any} */ error) {
  const code = error?.code;
  if (code && /** @type {any} */ (MESSAGES)[code]) return /** @type {any} */ (MESSAGES)[code];
  if (error?.status >= 400 && error.status < 500 && error.message) return error.message;
  return MESSAGES.UNKNOWN;
}
