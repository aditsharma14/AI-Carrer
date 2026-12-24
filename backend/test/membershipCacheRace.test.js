import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const membershipCache = require('../src/modules/identity/membershipCache');

// The cache is only an optimisation, so what matters is that it never keeps a value that a write has made wrong (ADR 0041).
afterEach(() => membershipCache.setTtlMs(0));

const deferred = () => {
  /** @type {(v: any) => void} */ let resolve = () => {};
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};

describe('membership cache: a load that started before an invalidation', () => {
  it('does not store its (older) result, so the next read loads again', async () => {
    membershipCache.setTtlMs(60_000);
    const slow = deferred();
    let loads = 0;
    const first = membershipCache.getOrLoad('u-race', () => { loads += 1; return slow.promise; });
    membershipCache.invalidate(); // a role change committed while the first read was still loading the old role
    slow.resolve(['old role']);
    expect(await first).toEqual(['old role']); // the caller that started earlier still gets what it loaded
    const second = await membershipCache.getOrLoad('u-race', async () => { loads += 1; return ['new role']; });
    expect(second).toEqual(['new role']);
    expect(loads).toBe(2);
  });

  it('a load that started after the invalidation is stored as usual', async () => {
    membershipCache.setTtlMs(60_000);
    membershipCache.invalidate();
    await membershipCache.getOrLoad('u-ok', async () => ['v']);
    let loads = 0;
    await membershipCache.getOrLoad('u-ok', async () => { loads += 1; return ['v2']; });
    expect(loads).toBe(0);
  });
});

describe('membership cache: clearAfter', () => {
  it('clears after the work has finished, not before', async () => {
    membershipCache.setTtlMs(60_000);
    await membershipCache.getOrLoad('u-c', async () => ['old']);
    let during;
    await membershipCache.clearAfter(async () => {
      during = await membershipCache.getOrLoad('u-c', async () => ['unexpected']);
    });
    expect(during).toEqual(['old']); // not cleared yet while the work runs
    expect(await membershipCache.getOrLoad('u-c', async () => ['new'])).toEqual(['new']);
  });

  it('clears when the work throws, and rethrows', async () => {
    membershipCache.setTtlMs(60_000);
    await membershipCache.getOrLoad('u-t', async () => ['old']);
    await expect(membershipCache.clearAfter(async () => { throw new Error('commit result unknown'); })).rejects.toThrow('commit result unknown');
    expect(await membershipCache.getOrLoad('u-t', async () => ['new'])).toEqual(['new']);
  });
});
