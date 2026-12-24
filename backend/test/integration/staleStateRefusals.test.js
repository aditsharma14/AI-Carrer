import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// A person acts on what they SAW. These writes say what that was, and the server answers 409 STALE_EDIT (with what is true now) when it has
// changed: an application's status, a member's role. Profile and organization settings send only the fields that changed, so a stale form
// cannot put back a value it never touched.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'Build and run backend services with node.js and mongodb for our hiring product.';

describe('writes that name what the person saw', () => {
  let harness;
  let ada;
  let bo;
  let orgId;
  let boMembership;
  const db = (name) => harness.mongoose.model(name).collection;
  const oid = (hex) => harness.mongoose.Types.ObjectId.createFromHexString(String(hex));

  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    const m = harness.mongoose;
    const seed = await createUserWithOrg(m, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    const boUser = await createUser(m, { password: PASSWORD, name: 'Bo Admin' });
    boMembership = await createMembership(m, { orgId, userId: boUser.id, role: 'org_admin' });
    ada = await login(harness, seed);
    bo = await login(harness, { user: boUser, organization: { id: orgId } });
  });

  async function application() {
    const job = (await ada.request('POST', '/jobs', { body: { title: 'Backend engineer', description: DESCRIPTION, status: 'open' } })).body;
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Sam Seeker' });
    await insertRaw(harness.mongoose, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    const sam = await login(harness, seed);
    const app = (await sam.request('POST', `/jobs/${job.id}/apply`)).body;
    return { job, app };
  }
  const move = (session, { job, app }, body) => session.request('PATCH', `/jobs/${job.id}/applications/${app.id}/status`, { body });

  describe('an application status move', () => {
    it('a move from the status the recruiter saw works', async () => {
      const a = await application();
      expect((await move(ada, a, { status: 'screening', expectedStatus: 'applied' })).status).toBe(200);
    });

    it('a recruiter who saw "applied" cannot reject what another recruiter already moved to "screening"; the answer says what it is now', async () => {
      const a = await application();
      expect((await move(bo, a, { status: 'screening', expectedStatus: 'applied' })).status).toBe(200);
      const stale = await move(ada, a, { status: 'rejected', expectedStatus: 'applied' });
      expect(stale.status).toBe(409);
      expect(stale.body.code).toBe('STALE_EDIT');
      expect(stale.body.details.current).toMatchObject({ id: a.app.id, status: 'screening' });
      expect((await db('Application').findOne({ _id: oid(a.app.id) })).status).toBe('screening');
    });

    it('without expectedStatus the move is judged against the current status as before', async () => {
      const a = await application();
      await move(bo, a, { status: 'screening' });
      expect((await move(ada, a, { status: 'rejected' })).status).toBe(200);
    });
  });

  describe('a role change', () => {
    const setRole = (session, role, expectedRole) => session.request('PATCH', `/organizations/members/${boMembership.id}`, { body: { role, ...(expectedRole ? { expectedRole } : {}) } });

    it('from the role the administrator saw works', async () => {
      expect((await setRole(ada, 'recruiter', 'org_admin')).status).toBe(200);
    });

    it('when the role is no longer the one shown it is a 409 STALE_EDIT with the current role, and nothing changes', async () => {
      await db('Membership').updateOne({ _id: oid(boMembership.id) }, { $set: { role: 'interviewer' } });
      const res = await setRole(ada, 'recruiter', 'org_admin');
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('STALE_EDIT');
      expect(res.body.details.current).toMatchObject({ membershipId: String(boMembership.id), role: 'interviewer' });
      expect((await db('Membership').findOne({ _id: oid(boMembership.id) })).role).toBe('interviewer');
    });

    it('without expectedRole it works as before', async () => {
      expect((await setRole(ada, 'recruiter')).status).toBe(200);
    });
  });

  describe('profile and organization settings: only the fields sent are written', () => {
    it('a stale form that sends only the name does not put back the old email', async () => {
      const me = await ada.request('GET', '/auth/me');
      const email = me.body.email ?? me.body.user?.email;
      expect((await ada.request('PATCH', '/users/me', { body: { name: 'Ada Renamed' } })).status).toBe(200);
      const user = await db('User').findOne({ _id: oid(ada.userId) });
      expect([user.name, user.email]).toEqual(['Ada Renamed', email]);
    });

    it('a request with neither field is a 400', async () => {
      expect((await ada.request('PATCH', '/users/me', { body: {} })).status).toBe(400);
    });

    it('changing only the sign-up switch leaves the name another administrator set', async () => {
      expect((await bo.request('PATCH', '/organizations/settings', { body: { name: 'New Name' } })).status).toBe(200);
      expect((await ada.request('PATCH', '/organizations/settings', { body: { settings: { allowSeekerSelfSignup: false } } })).status).toBe(200);
      const org = await db('Organization').findOne({ _id: oid(orgId) });
      expect([org.name, org.settings.allowSeekerSelfSignup]).toEqual(['New Name', false]);
    });
  });
});
