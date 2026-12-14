import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { assertSafeOutboundUrl, isPrivateAddress } = require('../src/lib/ssrfGuard');

const lookupTo = (...addresses) => async () => addresses.map((address) => ({ address }));

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1'])(
    'is private: %s', (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '93.184.216.34', '2606:4700:4700::1111'])('is public: %s', (ip) => expect(isPrivateAddress(ip)).toBe(false));
  it('refuses what is not an IP', () => expect(isPrivateAddress('example.com')).toBe(true));
});

describe('assertSafeOutboundUrl', () => {
  it('accepts an https URL whose host resolves to a public address', async () => {
    const url = await assertSafeOutboundUrl('https://example.com/a?b=1', { lookup: lookupTo('93.184.216.34') });
    expect(url.hostname).toBe('example.com');
  });
  it.each([
    ['plain http', 'http://example.com/'],
    ['file scheme', 'file:///etc/passwd'],
    ['gopher scheme', 'gopher://example.com/'],
    ['credentials in the URL', 'https://user:pw@example.com/'],
    ['localhost', 'https://localhost/'],
    ['a .localhost name', 'https://api.localhost/'],
    ['the GCP metadata name', 'https://metadata.google.internal/'],
    ['a .internal name', 'https://db.internal/'],
    ['the cloud metadata IP', 'https://169.254.169.254/latest/meta-data/'],
    ['loopback IP', 'https://127.0.0.1/'],
    ['IPv6 loopback', 'https://[::1]/'],
    ['a private IP', 'https://10.0.0.5/'],
    ['not a URL', 'not a url'],
  ])('refuses %s', async (_label, input) => {
    await expect(assertSafeOutboundUrl(input, { lookup: lookupTo('93.184.216.34') })).rejects.toThrow();
  });
  it('refuses a public-looking name that resolves inside the network, and one that resolves to nothing', async () => {
    await expect(assertSafeOutboundUrl('https://evil.example/', { lookup: lookupTo('93.184.216.34', '10.0.0.9') })).rejects.toThrow(/private/);
    await expect(assertSafeOutboundUrl('https://evil.example/', { lookup: lookupTo() })).rejects.toThrow(/resolve/);
  });
  it('allows plain http only when asked', async () => {
    await expect(assertSafeOutboundUrl('http://example.com/', { allowHttp: true, lookup: lookupTo('93.184.216.34') })).resolves.toBeTruthy();
  });
});

// Every outbound fetch in src/ is reviewed. Today each one targets an operator-configured URL, never user input. A new one must be
// added here on purpose, with that review (and assertSafeOutboundUrl if the URL can be influenced by a user).
describe('outbound fetch allowlist', () => {
  const REVIEWED = new Set([
    'ai/client/providers/openModelChat.js', // model provider: base URL from the environment
    'ai/serviceClient.js', // the Python AI service: URL from the environment, requests HMAC-signed
    'lib/health.js', // readiness probe of the configured AI service
    'lib/errorReporter.js', // optional Sentry-compatible reporting: DSN from the environment, off by default
  ]);
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const src = path.resolve(__dirname, '../src');
  it('finds no fetch( call outside the reviewed files', () => {
    const offenders = walk(src)
      .filter((f) => f.endsWith('.js'))
      .filter((f) => /(^|[^.\w])fetch\(|require\(['"](axios|node-fetch|got|undici)['"]\)|\bhttps?\.(get|request)\(/.test(fs.readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '')))
      .map((f) => path.relative(src, f).split(path.sep).join('/'))
      .filter((f) => !REVIEWED.has(f));
    expect(offenders).toEqual([]);
  });
});
