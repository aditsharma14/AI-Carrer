import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, createUser, createMembership } = require('./support/factories');
const { login } = require('./support/session');
const membershipCache = require('../../src/modules/identity/membershipCache');

// CHANGING A MEMBER'S ROLE (ADR 0041). The message "make someone else an administrator first" needs a route that does it. Administrators
// only; the last active administrator cannot be demoted (the same organization lock as removal); audited; effective on the next request.
const PASSWORD = 'correct-horse-battery';

describe('changing a member role', () => {
  let harness;
  let orgId;
  let adminOne;
  let memberships = {};
  const oid = (hex) => harness.mongoose.Types.ObjectId.createFromHexString(String(hex));
  const db = (name) => harness.mongoose.model(name).collection;
  const setRole = (session, membershipId, role) => session.request('PATCH', `/organizations/members/${membershipId}`, { body: { role } });
  const roleOf = async (membershipId) => (await db('Membership').findOne({ _id: oid(membershipId) })).role;
  const activeAdmins = () => db('Membership').countDocuments({ orgId: oid(orgId), role: 'org_admin', status: 'active' });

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
  afterEach(() => membershipCache.setTtlMs(0));
  beforeEach(async () => {
    await harness.reset();
    memberships = {};
    const seed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    memberships.one = String((await db('Membership').findOne({ userId: seed.user.id }))._id);
    adminOne = await login(harness, seed);
  });

  it('lets an administrator change a role, answers with the member, and records from and to', async () => {
    await join('Rae Recruiter', 'recruiter');
    const res = await setRole(adminOne, memberships['Rae Recruiter'], 'hiring_manager');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ membershipId: memberships['Rae Recruiter'], role: 'hiring_manager', status: 'active' });
    expect(await roleOf(memberships['Rae Recruiter'])).toBe('hiring_manager');
    const audit = await db('AuditLog').find({ action: 'member.role_changed' }).toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0].metadata).toMatchObject({ from: 'recruiter', to: 'hiring_manager' });
    expect(String(audit[0].targetId)).toBe(memberships['Rae Recruiter']);
  });

  it('setting the role a member already has changes nothing and writes no audit entry', async () => {
    await join('Rae Recruiter', 'recruiter');
    expect((await setRole(adminOne, memberships['Rae Recruiter'], 'recruiter')).status).toBe(200);
    expect(await db('AuditLog').countDocuments({ action: 'member.role_changed' })).toBe(0);
  });

  it('is for administrators only', async () => {
    const rae = await join('Rae Recruiter', 'recruiter');
    const sessionRae = await login(harness, rae);
    expect((await setRole(sessionRae, memberships['Rae Recruiter'], 'org_admin')).status).toBe(403);
    expect(await roleOf(memberships['Rae Recruiter'])).toBe('recruiter');
  });

  // P2-04: nothing assigns an interviewer to a candidate, so the role led to a dead end. It cannot be given any more (invite or change); a
  // person who already has it keeps it, and it can be changed to a role that exists.
  it('does not offer the interviewer role any more, but an existing interviewer keeps it and can be moved on', async () => {
    await join('Rae Recruiter', 'recruiter');
    expect((await setRole(adminOne, memberships['Rae Recruiter'], 'interviewer')).status).toBe(400);
    expect((await adminOne.request('POST', '/organizations/invites', { body: { email: 'iv@team-role.test', role: 'interviewer' } })).status).toBe(400);
    await db('Membership').updateOne({ _id: oid(memberships['Rae Recruiter']) }, { $set: { role: 'interviewer' } });
    expect(await roleOf(memberships['Rae Recruiter'])).toBe('interviewer');
    expect((await setRole(adminOne, memberships['Rae Recruiter'], 'recruiter')).status).toBe(200);
  });

  it('refuses a role that is not a team role (seeker, or nonsense)', async () => {
    await join('Rae Recruiter', 'recruiter');
    expect((await setRole(adminOne, memberships['Rae Recruiter'], 'seeker')).status).toBe(400);
    expect((await setRole(adminOne, memberships['Rae Recruiter'], 'root')).status).toBe(400);
    expect(await roleOf(memberships['Rae Recruiter'])).toBe('recruiter');
  });

  it('cannot reach a membership of another organization, and an invitation is not a member', async () => {
    const other = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Elsewhere' });
    const theirs = String((await db('Membership').findOne({ userId: other.user.id }))._id);
    expect((await setRole(adminOne, theirs, 'recruiter')).status).toBe(404);
    expect(await roleOf(theirs)).toBe('org_admin');
    await join('Ivy Invited', 'recruiter', 'invited');
    expect((await setRole(adminOne, memberships['Ivy Invited'], 'org_admin')).status).toBe(404);
  });

  it('refuses to demote the last active administrator, themselves included, and changes nothing', async () => {
    const res = await setRole(adminOne, memberships.one, 'recruiter');
    expect([res.status, res.body.code]).toEqual([409, 'LAST_ADMIN']);
    expect(await roleOf(memberships.one)).toBe('org_admin');
    await join('Bo Admin', 'org_admin');
    expect((await setRole(adminOne, memberships.one, 'recruiter')).status).toBe(200);
    expect(await activeAdmins()).toBe(1);
  });

  it('does not count an invited or suspended administrator as one who is left', async () => {
    await join('Bo Admin', 'org_admin', 'suspended');
    await join('Ivy Invited', 'org_admin', 'invited');
    const res = await setRole(adminOne, memberships.one, 'recruiter');
    expect([res.status, res.body.code]).toEqual([409, 'LAST_ADMIN']);
  });

  it('two administrators demoting each other at the same moment: one succeeds, one is refused, one administrator is left', async () => {
    for (let round = 0; round < 3; round++) {
      await db('Membership').deleteMany({ role: 'org_admin', orgId: oid(orgId) });
      const a = await join(`A${round}`, 'org_admin');
      const b = await join(`B${round}`, 'org_admin');
      const sessionA = await login(harness, a);
      const sessionB = await login(harness, b);
      const results = await Promise.all([setRole(sessionA, memberships[`B${round}`], 'recruiter'), setRole(sessionB, memberships[`A${round}`], 'recruiter')]);
      // the loser is no longer an administrator when its turn comes, so it is refused as an actor (403), not by the last-administrator rule (409)
      expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
      expect(await activeAdmins()).toBe(1);
    }
  });

  it('a demotion and a removal at the same moment cannot leave the organization without an administrator', async () => {
    for (let round = 0; round < 3; round++) {
      await db('Membership').deleteMany({ role: 'org_admin', orgId: oid(orgId) });
      const a = await join(`A${round}`, 'org_admin');
      const b = await join(`B${round}`, 'org_admin');
      const sessionA = await login(harness, a);
      const sessionB = await login(harness, b);
      const results = await Promise.all([setRole(sessionA, memberships[`B${round}`], 'recruiter'), sessionB.request('DELETE', `/organizations/members/${memberships[`A${round}`]}`)]);
      expect(results.filter((r) => r.status === 403)).toHaveLength(1);
      expect(await activeAdmins()).toBe(1);
    }
  });

  it('takes effect on the demoted person\'s very next request, even with the membership cache on', async () => {
    membershipCache.setTtlMs(60_000);
    const bo = await join('Bo Admin', 'org_admin');
    const sessionBo = await login(harness, bo);
    expect((await sessionBo.request('PATCH', '/organizations/settings', { body: { name: 'Renamed Org' } })).status).toBe(200); // warms the cache
    expect((await setRole(adminOne, memberships['Bo Admin'], 'recruiter')).status).toBe(200);
    expect((await sessionBo.request('PATCH', '/organizations/settings', { body: { name: 'Again' } })).status).toBe(403);
  });
});
