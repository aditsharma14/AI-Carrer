// R5. Outbound-request guard. Nothing in the API fetches a URL a user typed today: the only outbound calls go to the model provider
// and the AI service, whose URLs come from the operator's environment. This guard is for the day that stops being true (a webhook,
// a "fetch my résumé from this link" feature): a user-influenced URL must pass assertSafeOutboundUrl() before any fetch.
// test/ssrfGuard.test.js also fails when a new `fetch(` appears in src/ outside the reviewed allowlist, so the day is not missed.
const net = require('node:net');
const dns = require('node:dns').promises;

const BLOCKED_HOSTNAMES = new Set(['localhost', 'metadata.google.internal', 'metadata']);

/**
 * @param {string} ip
 */
function ipv4Parts(ip) {
  return ip.split('.').map(Number);
}

// True for loopback, private, link-local (cloud metadata 169.254.169.254), CGNAT, multicast, reserved and unspecified addresses.
/**
 * @param {string} ip
 */
function isPrivateAddress(ip) {
  const family = net.isIP(ip);
  if (family === 4) {
    const [a, b] = ipv4Parts(ip);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (family === 6) {
    const lower = ip.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPrivateAddress(mapped[1]);
    return lower === '::' || lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith('ff');
  }
  return true; // not an IP at all: refuse rather than guess
}

class UnsafeUrlError extends Error {
  /**
   * @param {string | undefined} message
   */
  constructor(message) {
    super(message);
    this.name = 'UnsafeUrlError';
  }
}

// Resolves the host and refuses when ANY address it resolves to is private (a name can point inside). Returns the parsed URL.
// `lookup` is injectable for tests. Allowed schemes default to https only. Embedded credentials are refused.
/**
 * @param {string | URL} input
 */
async function assertSafeOutboundUrl(input, { allowHttp = false, lookup = (/** @type {string} */ host) => dns.lookup(host, { all: true }) } = {}) {
  let url;
  try {
    url = new URL(input);
  } catch {
    throw new UnsafeUrlError('not a valid URL');
  }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) throw new UnsafeUrlError(`scheme ${url.protocol} is not allowed`);
  if (url.username || url.password) throw new UnsafeUrlError('credentials in the URL are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.localhost') || host.endsWith('.internal')) throw new UnsafeUrlError('host is not allowed');
  if (net.isIP(host)) {
    if (isPrivateAddress(host)) throw new UnsafeUrlError('address is not allowed');
    return url;
  }
  const addresses = await lookup(host);
  if (!addresses.length) throw new UnsafeUrlError('host did not resolve');
  if (addresses.some((a) => isPrivateAddress(a.address))) throw new UnsafeUrlError('host resolves to a private address');
  return url;
}

module.exports = { assertSafeOutboundUrl, isPrivateAddress, UnsafeUrlError };
