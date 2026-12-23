// The email links carry their token after the # (…/reset-password#token=…), which a browser never sends to a
// server or in a Referer header. Read it once, then take it out of the address bar and the history entry so
// it is not left lying around in screenshots, shared URLs or browser history.
// `name` is the fragment key: 'token' for the account emails, 'invite' for the signup link of an invitation.
//
// React may render a page, throw that render away (something beside it suspended) and render it again; the first render has already taken
// the token out of the address bar. So what was taken is kept until the page has committed and calls releaseToken, and a render that runs
// again gets it back.
const taken = new Map();

export function takeTokenFromHash(name = 'token') {
  const token = new URLSearchParams(window.location.hash.replace(/^#/, '')).get(name) || '';
  if (token) {
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    taken.set(name, token);
    return token;
  }
  return taken.get(name) || '';
}

// Call from an effect: the page has committed and holds the token in its own state.
export function releaseToken(name = 'token') {
  taken.delete(name);
}
