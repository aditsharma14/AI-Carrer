// Phase 2: the demo service against fakes (no database needed): seeding is idempotent, reset erases through the real account-erasure path,
// sign-in is one click only for the listed accounts and only when demo mode is on, and nothing returned carries a password or hash.
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDemoService } = require('../src/modules/demo/demo.service');
const { DEMO_ACCOUNTS, DEMO_JOBS } = require('../src/modules/demo/demoData');

function fakes({ enabled = true, existing = [] } = {}) {
  const users = new Map(existing.map((e) => [e, { _id: `id-${e}`, email: e, name: e }]));
  const calls = { createUser: [], createOrg: [], createMembership: [], createJob: [], deleteAccount: [], session: [] };
  const deps = {
    config: () => ({ enabled, password: 'demo-password-123' }),
    hash: async (p) => `hash(${p.length})`,
    users: {
      findByEmail: async (email) => users.get(email) || null,
      create: async (data) => { calls.createUser.push(data); const u = { _id: `id-${data.email}`, ...data }; users.set(data.email, u); return u; },
    },
    organizations: { create: async (data) => { calls.createOrg.push(data); return { _id: `org-${data.name}`, ...data }; } },
    memberships: { create: async (data) => { calls.createMembership.push(data); return data; } },
    jobs: { createJob: async (orgId, by, data) => { calls.createJob.push({ orgId, by, title: data.title }); return {}; } },
    // Like the real erasure, it removes the person.
    erase: { deleteAccount: async (userId, password) => { calls.deleteAccount.push({ userId, password }); for (const [email, u] of users) if (u._id === userId) users.delete(email); } },
    sessions: { start: async (user) => { calls.session.push(user.email); return { accessToken: 'at', refreshToken: 'rt' }; }, toPublic: (u) => ({ id: String(u._id), name: u.name, email: u.email }) },
    audit: { record: vi.fn(async () => {}) },
    transaction: { run: async (fn) => fn(null) },
  };
  return { deps, calls, users };
}

describe('demo service', () => {
  it('lists the sign-in buttons without emails, hashes or the password', () => {
    const { deps } = fakes();
    const list = createDemoService(deps).listAccounts();
    expect(list.map((a) => a.key)).toEqual(DEMO_ACCOUNTS.map((a) => a.key));
    expect(JSON.stringify(list)).not.toMatch(/demo-password|hash|@/);
    for (const a of list) expect(a).toEqual({ key: expect.any(String), label: expect.any(String), role: expect.any(String), description: expect.any(String) });
  });

  it('refuses everything when demo mode is off', async () => {
    const { deps } = fakes({ enabled: false });
    const svc = createDemoService(deps);
    expect(svc.isEnabled()).toBe(false);
    await expect(svc.loginAs('recruiter', {})).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.seed()).rejects.toMatchObject({ statusCode: 404 });
    await expect(svc.reset()).rejects.toMatchObject({ statusCode: 404 });
  });

  it('seeds every account with its own organization, a membership and, for the recruiter, the demo jobs', async () => {
    const { deps, calls } = fakes();
    await createDemoService(deps).seed();
    expect(calls.createUser).toHaveLength(DEMO_ACCOUNTS.length);
    expect(calls.createOrg).toHaveLength(DEMO_ACCOUNTS.length);
    expect(calls.createMembership.map((m) => m.role).sort()).toEqual(DEMO_ACCOUNTS.map((a) => a.role).sort());
    expect(calls.createJob).toHaveLength(DEMO_JOBS.length);
    expect(new Set(calls.createJob.map((j) => j.orgId)).size).toBe(1);
    expect(calls.createUser.every((u) => u.passwordHash.startsWith('hash('))).toBe(true);
  });

  it('seeding twice creates nothing the second time', async () => {
    const { deps, calls } = fakes();
    const svc = createDemoService(deps);
    await svc.seed();
    const first = { users: calls.createUser.length, jobs: calls.createJob.length };
    await svc.seed();
    expect(calls.createUser.length).toBe(first.users);
    expect(calls.createJob.length).toBe(first.jobs);
  });

  it('reset erases each existing demo account through account erasure with the demo password, then seeds again', async () => {
    const { deps, calls } = fakes({ existing: DEMO_ACCOUNTS.map((a) => a.email) });
    const out = await createDemoService(deps).reset();
    expect(calls.deleteAccount).toHaveLength(DEMO_ACCOUNTS.length);
    expect(calls.deleteAccount.every((c) => c.password === 'demo-password-123')).toBe(true);
    expect(out.erased).toBe(DEMO_ACCOUNTS.length);
    expect(out.seeded).toBe(DEMO_ACCOUNTS.length);
  });

  it('reset on a clean database just seeds', async () => {
    const { deps, calls } = fakes();
    const out = await createDemoService(deps).reset();
    expect(calls.deleteAccount).toHaveLength(0);
    expect(out).toMatchObject({ erased: 0, seeded: DEMO_ACCOUNTS.length });
  });

  it('signs in as a listed account in one step, audits it, and returns no password or hash', async () => {
    const { deps, calls } = fakes({ existing: DEMO_ACCOUNTS.map((a) => a.email) });
    const result = await createDemoService(deps).loginAs('seeker', { deviceLabel: 'test' });
    expect(result.accessToken).toBe('at');
    expect(result.refreshToken).toBe('rt');
    expect(result.user.email).toBe(DEMO_ACCOUNTS.find((a) => a.key === 'seeker').email);
    expect(calls.session).toEqual([DEMO_ACCOUNTS.find((a) => a.key === 'seeker').email]);
    expect(deps.audit.record).toHaveBeenCalledWith(null, expect.anything(), 'demo.login', expect.anything());
    expect(JSON.stringify(result)).not.toMatch(/passwordHash|demo-password/);
  });

  it('an unknown key, or a key that is not an own property, is a plain 404', async () => {
    const { deps } = fakes({ existing: DEMO_ACCOUNTS.map((a) => a.email) });
    const svc = createDemoService(deps);
    for (const key of ['admin', '', 'constructor', '__proto__', undefined, 42]) {
      await expect(svc.loginAs(key, {}), String(key)).rejects.toMatchObject({ statusCode: 404 });
    }
  });

  it('signing in before the demo has been seeded tells the operator, with a 503', async () => {
    const { deps } = fakes();
    await expect(createDemoService(deps).loginAs('recruiter', {})).rejects.toMatchObject({ statusCode: 503 });
  });
});
