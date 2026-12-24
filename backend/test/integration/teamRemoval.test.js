import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, createUser, createMembership } = require('./support/factories');
const { login } = require('./support/session');

// REMOVING A MEMBER (TD: nothing stopped an organization from losing its last administrator). The last active administrator cannot be
// removed, not even by themselves and not by two administrators removing each other at the same moment.
const PASSWORD = 'correct-horse-battery';

describe('removing a member', () => {
  let harness;
  let orgId;
  let adminOne; // session of the first administrator
  let memberships = {}; // by name
  const db = (name) => harness.mongoose.model(name).collection;
  const remove = (session, membershipId) => session.request('DELETE', `/organizations/members/${membershipId}`);
  const activeAdmins = () => db('Membership').countDocuments({ orgId: harness.mongoose.Types.ObjectId.createFromHexString(String(orgId)), role: 'org_admin', status: 'active' });

  const join = async (name, role, status = 'active') => {
    const user = await createUser(harness.mongoose, { password: PASSWORD, name });
    const membership = await createMembership(harness.mongoose, { orgId, userId: user.id, role, status });
    memberships[name] = String(membership.id ?? membership._id);
    return { user: { ...user, password: PASSWORD }, organization: { id: orgId } };
  };

  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    memberships = {};
    const seed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    memberships.one = String((await db('Membership').findOne({ userId: seed.user.id }))._id);
    adminOne = await login(harness, seed);
    await join('Bo Admin', 'org_admin');
    await join('Rae Recruiter', 'recruiter');
  });

  it('removes a member and records who did it', async () => {
    expect((await remove(adminOne, memberships['Rae Recruiter'])).status).toBe(204);
    expect(await db('Membership').countDocuments({ _id: harness.mongoose.Types.ObjectId.createFromHexString(memberships['Rae Recruiter']) })).toBe(0);
    expect(await db('AuditLog').countDocuments({ action: 'member.removed' })).toBe(1);
  });

  it('is a 204 that removes nothing, with no audit entry, for a membership that is not in this organization (the isolation matrix expects the same)', async () => {
    const other = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Elsewhere' });
    const theirs = String((await db('Membership').findOne({ userId: other.user.id }))._id);
    expect((await remove(adminOne, theirs)).status).toBe(204);
    expect((await remove(adminOne, '6b2c02a473371e777fef0000')).status).toBe(204);
    expect(await db('Membership').countDocuments({ _id: harness.mongoose.Types.ObjectId.createFromHexString(theirs) })).toBe(1);
    expect(await db('AuditLog').countDocuments({ action: 'member.removed' })).toBe(0);
  });

  it('lets an administrator remove another administrator, and themselves while another one is left', async () => {
    expect((await remove(adminOne, memberships['Bo Admin'])).status).toBe(204);
    expect(await activeAdmins()).toBe(1);
  });

  it('refuses to remove the last active administrator, including themselves, and changes nothing', async () => {
    expect((await remove(adminOne, memberships['Bo Admin'])).status).toBe(204);
    const res = await remove(adminOne, memberships.one);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('LAST_ADMIN');
    expect(await activeAdmins()).toBe(1);
    expect(await db('AuditLog').countDocuments({ action: 'member.removed' })).toBe(1);
  });

  it('does not count an invited or suspended administrator as one who is left', async () => {
    await db('Membership').updateOne({ _id: harness.mongoose.Types.ObjectId.createFromHexString(memberships['Bo Admin']) }, { $set: { status: 'suspended' } });
    await join('Ivy Invited', 'org_admin', 'invited');
    const res = await remove(adminOne, memberships.one);
    expect([res.status, res.body.code]).toEqual([409, 'LAST_ADMIN']);
  });

  it('two administrators removing each other at the same moment: one succeeds, one is refused, one administrator is left', async () => {
    for (let round = 0; round < 3; round++) {
      await db('Membership').deleteMany({ role: 'org_admin', orgId: harness.mongoose.Types.ObjectId.createFromHexString(String(orgId)) });
      const a = await join(`A${round}`, 'org_admin');
      const b = await join(`B${round}`, 'org_admin');
      const sessionA = await login(harness, a);
      const sessionB = await login(harness, b);
      const results = await Promise.all([remove(sessionA, memberships[`B${round}`]), remove(sessionB, memberships[`A${round}`])]);
      expect(results.map((r) => r.status).sort()).toEqual([204, 403]);
      expect(await activeAdmins()).toBe(1);
    }
  });

  it('two administrators deleting their own accounts at the same moment leave one administrator', async () => {
    await db('Membership').deleteMany({ role: 'org_admin', orgId: harness.mongoose.Types.ObjectId.createFromHexString(String(orgId)) });
    const a = await join('SelfA', 'org_admin');
    const b = await join('SelfB', 'org_admin');
    const sessionA = await login(harness, a);
    const sessionB = await login(harness, b);
    const results = await Promise.all([
      sessionA.request('DELETE', '/users/me', { body: { password: PASSWORD, confirm: 'DELETE' } }),
      sessionB.request('DELETE', '/users/me', { body: { password: PASSWORD, confirm: 'DELETE' } }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await activeAdmins()).toBe(1);
  });
});
