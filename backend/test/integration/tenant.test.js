import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, findMembershipRaw } = require('./support/factories');

// ============================================================================
// TEN-01 REGRESSION TESTS: TENANT RESOLUTION THROUGH THE REAL PLUGIN
// ============================================================================
// Until M1.1, backend/src/plugins/tenantScope.plugin.js registered
// `schema.pre(method, function (next) {...})`. Mongoose 9 passes no `next`
// to pre-hooks, so every query on a tenant-scoped model threw
// "next is not a function", including the membership lookup that tenant
// resolution performs for every authenticated tenant-scoped request.
//
// M1.0 shipped this file with a KNOWN-DEFECT block asserting that failure and
// the tests below written as `it.fails`. M1.1 fixed the plugin and completed
// the transition the M1.0 header prescribed: the known-defect block was
// deleted and every `it.fails(` became `it(`, with the SAME assertions.
//
// These are now ordinary tests: they pass only through real tenant isolation
// against a real MongoDB. TEN-01 is closed only when the CI `integration` job
// is green on main with them running (see docs/STAFF_ENGINEERING_ROADMAP.md).
// The per-endpoint isolation matrix is in isolation.test.js, and the
// per-method plugin checks are in tenantPlugin.test.js.
// ============================================================================

const PASSWORD = 'correct-horse-battery';

describe('tenant resolution against a real database', () => {
  let harness;

  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
  });

  async function loginAs(user) {
    const res = await harness.request('POST', '/auth/login', { body: { email: user.email, password: PASSWORD } });
    expect(res.status).toBe(200);
    return res.body.accessToken;
  }

  it('canary: the seeded membership exists and is active (read with the native driver)', async () => {
    const { user, organization } = await createUserWithOrg(harness.mongoose);
    const raw = await findMembershipRaw(harness.mongoose, { userId: user.id });

    expect(raw).toMatchObject({ role: 'org_admin', status: 'active' });
    expect(String(raw.orgId)).toBe(String(organization.id));
  });

  describe('TARGET BEHAVIOR (TEN-01 regression tests)', () => {
    it('resolves the caller\'s tenant: settings are returned for the caller\'s own organization', async () => {
      const { user, organization } = await createUserWithOrg(harness.mongoose, { password: PASSWORD });
      const token = await loginAs(user);

      const res = await harness.request('GET', '/organizations/settings', { token });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe(organization.name);
    });

    it('lists the caller\'s memberships with the organization name and role', async () => {
      const { user, organization } = await createUserWithOrg(harness.mongoose, { password: PASSWORD });
      const token = await loginAs(user);

      const res = await harness.request('GET', '/organizations/my-memberships', { token });

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0]).toMatchObject({ orgName: organization.name, role: 'org_admin' });
    });

    it('isolates tenants: a user cannot act in an organization they do not belong to', async () => {
      const a = await createUserWithOrg(harness.mongoose, { password: PASSWORD });
      const b = await createUserWithOrg(harness.mongoose, { password: PASSWORD });
      const tokenB = await loginAs(b.user);

      const res = await harness.request('GET', '/organizations/settings', { token: tokenB, orgId: a.organization.id });

      expect(res.status).toBe(403);
    });

    it('isolates tenants: a user\'s own organization is returned, never another tenant\'s', async () => {
      const a = await createUserWithOrg(harness.mongoose, { password: PASSWORD });
      const b = await createUserWithOrg(harness.mongoose, { password: PASSWORD });
      const tokenB = await loginAs(b.user);

      const res = await harness.request('GET', '/organizations/settings', { token: tokenB });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe(b.organization.name);
      expect(res.body.name).not.toBe(a.organization.name);
    });
  });
});
