import { describe, it, expect, beforeEach } from 'vitest';
import { startAnalytics } from './analytics';

const scripts = () => [...document.head.querySelectorAll('script[data-analytics]')];

describe('analytics (off unless the operator configures it)', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
  });

  it('adds nothing when no source is configured', () => {
    expect(startAnalytics({ src: '', domain: '', doNotTrack: '0' })).toBe(false);
    expect(scripts()).toHaveLength(0);
  });

  it('adds one deferred script when a secure source is configured', () => {
    expect(
      startAnalytics({
        src: 'https://stats.example.org/script.js',
        domain: 'app.example.org',
        doNotTrack: '0',
      })
    ).toBe(true);
    const [tag] = scripts();
    expect(scripts()).toHaveLength(1);
    expect(/** @type {any} */ (tag).src).toBe('https://stats.example.org/script.js');
    expect(/** @type {any} */ (tag).defer).toBe(true);
    expect(tag.getAttribute('data-domain')).toBe('app.example.org');
  });

  it('does not add it twice', () => {
    const cfg = { src: 'https://stats.example.org/script.js', domain: '', doNotTrack: '0' };
    startAnalytics(cfg);
    expect(startAnalytics(cfg)).toBe(false);
    expect(scripts()).toHaveLength(1);
  });

  it('respects Do Not Track, in both spellings', () => {
    for (const doNotTrack of ['1', 'yes']) {
      expect(
        startAnalytics({ src: 'https://stats.example.org/script.js', domain: '', doNotTrack })
      ).toBe(false);
    }
    expect(scripts()).toHaveLength(0);
  });

  it('refuses a source that is not https, so a typo or a downgrade cannot load code over plain http', () => {
    for (const src of [
      'http://stats.example.org/s.js',
      '//stats.example.org/s.js',
      'javascript:alert(1)',
      'data:text/javascript,1',
      'not a url',
    ]) {
      expect(startAnalytics({ src, domain: '', doNotTrack: '0' }), src).toBe(false);
    }
    expect(scripts()).toHaveLength(0);
  });
});
