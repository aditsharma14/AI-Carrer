// The email links carry their token after the # (…/reset-password#token=…), which a browser never sends to a
// server or in a Referer header. Read it once, then take it out of the address bar and the history entry so
// it is not left lying around in screenshots, shared URLs or browser history.
// `name` is the fragment key: 'token' for the account emails, 'invite' for the signup link of an invitation.
export function takeTokenFromHash(name = 'token') {
  const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get(name) || '';
  if (token)
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return token;
}
