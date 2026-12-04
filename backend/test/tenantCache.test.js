import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mongoose = require('mongoose');
const membershipRepository = require('../src/modules/identity/membership.repository');
const membershipCache = require('../src/modules/identity/membershipCache');
const resolveTenant = require('../src/middleware/tenant.middleware');

// resolveTenant() ends by running the rate limiter, which sets response headers.
const fakeRes = () => ({ setHeader() {}, set() {}, getHeader() {}, headersSent: false });

afterEach(() => {
  vi.restoreAllMocks();
  membershipCache.setTtlMs(0); // the default under test
});

const membership = (role) => ({ _id: new mongoose.Types.ObjectId(), orgId: { _id: new mongoose.Types.ObjectId(), name: 'Org' }, role });
const orgOf = (m) => String(m.orgId._id);
function run(userId, headers = {}) {
  const req = { user: { id: userId }, headers };
  return new Promise((resolve) => resolveTenant()(req, fakeRes(), (err) => resolve({ req, err })));
}

describe('which organization a request is for (AUTH-04)', () => {
  it('no header and exactly one membership: that one', async () => {
    const only = membership('seeker');
    vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([only]);
    const { req, err } = await run('u1');
    expect(err).toBeUndefined();
    expect(req.tenant.id).toBe(orgOf(only));
  });

  it('no header and several memberships: refused with 400, not guessed', async () => {
    vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([membership('seeker'), membership('recruiter')]);
    const { req, err } = await run('u1');
    expect(err.statusCode).toBe(400);
    expect(err.message).toMatch(/X-Org-Id/);
    expect(req.tenant).toBeUndefined();
  });

  it('the header names the organization, whichever memberships exist', async () => {
    const a = membership('seeker');
    const b = membership('recruiter');
    vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([a, b]);
    expect((await run('u1', { 'x-org-id': orgOf(b) })).req.tenant.role).toBe('recruiter');
    expect((await run('u1', { 'x-org-id': orgOf(a) })).req.tenant.role).toBe('seeker');
  });
});

describe('the membership cache', () => {
  it('queries once for repeated requests inside the TTL, and again after it', async () => {
    membershipCache.setTtlMs(60_000);
    const find = vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([membership('seeker')]);

    await run('cache-user');
    await run('cache-user');
    await run('cache-user');
    expect(find).toHaveBeenCalledTimes(1);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 61_000);
    await run('cache-user');
    vi.useRealTimers();
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('is per user', async () => {
    membershipCache.setTtlMs(60_000);
    const find = vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([membership('seeker')]);
    await run('user-a');
    await run('user-b');
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('a membership change drops it at once (removing a member takes effect without waiting for the TTL)', async () => {
    membershipCache.setTtlMs(60_000);
    const find = vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([membership('seeker')]);
    await run('u-change');
    membershipCache.invalidate();
    await run('u-change');
    expect(find).toHaveBeenCalledTimes(2);
  });

  it('is off when the TTL is 0', async () => {
    membershipCache.setTtlMs(0);
    const find = vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([membership('seeker')]);
    await run('u0');
    await run('u0');
    expect(find).toHaveBeenCalledTimes(2);
  });
});
