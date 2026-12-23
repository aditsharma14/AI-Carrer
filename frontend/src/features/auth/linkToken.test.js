import { describe, it, expect, beforeEach } from 'vitest';
import { takeTokenFromHash, releaseToken } from './linkToken';

// React may render a page, throw that render away (a sibling suspended) and render it again. The first render took the token out of the
// address bar, so the second one must still get it, or a person who opens the link while signed in is told the link is invalid.
describe('taking a token from the address bar', () => {
  beforeEach(() => {
    releaseToken('token');
    releaseToken('invite');
    window.history.replaceState(null, '', '/verify-email');
  });

  it('returns the token and takes it out of the address bar', () => {
    window.history.replaceState(null, '', '/verify-email#token=abc.def');
    expect(takeTokenFromHash()).toBe('abc.def');
    expect(window.location.hash).toBe('');
  });

  it('gives the same token to a render that runs again after the first was thrown away', () => {
    window.history.replaceState(null, '', '/verify-email#token=abc.def');
    expect(takeTokenFromHash()).toBe('abc.def');
    expect(takeTokenFromHash()).toBe('abc.def');
  });

  it('forgets it once the page has committed, so a later visit without a link gets none', () => {
    window.history.replaceState(null, '', '/signup#invite=xyz');
    expect(takeTokenFromHash('invite')).toBe('xyz');
    releaseToken('invite');
    expect(takeTokenFromHash('invite')).toBe('');
  });

  it('a new link replaces an older one that was never released', () => {
    window.history.replaceState(null, '', '/verify-email#token=one');
    takeTokenFromHash();
    window.history.replaceState(null, '', '/verify-email#token=two');
    expect(takeTokenFromHash()).toBe('two');
  });
});
