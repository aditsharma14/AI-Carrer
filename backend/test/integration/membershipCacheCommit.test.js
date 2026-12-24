import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, createUser, createMembership } = require('./support/factories');
const { login } = require('./support/session');
const membershipCache = require('../../src/modules/identity/membershipCache');
const membershipRepository = require('../../src/modules/identity/membership.repository');

// THE MEMBERSHIP CACHE AND THE COMMIT (ADR 0041). The cache is OFF by default under test, so every test here turns it ON. A write that
// clears the cache BEFORE its transaction commits leaves a gap: a request in the gap reads the old committed row and caches it again.
// Each test runs a request from the person concerned in exactly that gap (after the write, before the commit), then checks the next one.
const PASSWORD = 'correct-horse-battery';

describe('the membership cache is cleared after the commit, on every path that writes a membership', () => {
  let harness;
  let orgId;
  let admin;
  let counter = 0;
  const oid = (hex) => harness.mongoose.Types.ObjectId.createFromHexString(String(hex));
  const db = (name) => harness.mongoose.model(name).collection;

  async function join(role, status = 'active') {
    counter += 1;
    const user = await createUser(harness.mongoose, { password: PASSWORD, name: `Member ${counter}` });
    await db('User').updateOne({ _id: user.id }, { $set: { emailVerifiedAt: new Date() } });
    const membership = await createMembership(harness.mongoose, { orgId, userId: user.id, role, status });
    const session = await login(harness, { user: { ...user, password: PASSWORD }, organization: { id: orgId } });
    return { session, membershipId: String(membership.id), userId: String(user.id), email: user.email };
  }
  /** Runs `during()` after the repository method has written (inside the open transaction) and before it commits. */
  function inGap(method, during) {
    const original = membershipRepository[method].bind(membershipRepository);
    return vi.spyOn(membershipRepository, method).mockImplementation(async (...args) => {
      const result = await original(...args);
      await during();
      return result;
    });
  }
  const roleOf = async (membershipId) => (await db('Membership').findOne({ _id: oid(membershipId) })).role;

  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    membershipCache.setTtlMs(0);
  });
  beforeEach(async () => {
    await harness.reset();
    membershipCache.setTtlMs(60_000);
    const seed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    admin = await login(harness, seed);
  });

  it('a demoted administrator who sends a request between the write and the commit cannot promote themselves back', async () => {
    const bo = await join('org_admin');
    expect((await bo.session.request('GET', '/organizations/settings')).status).toBe(200); // warms the cache with org_admin
    let inTheGap;
    inGap('setRole', async () => {
      inTheGap = await bo.session.request('GET', '/organizations/settings'); // the old role is still the committed one
    });
    expect((await admin.request('PATCH', `/organizations/members/${bo.membershipId}`, { body: { role: 'recruiter' } })).status).toBe(200);
    expect(inTheGap.status).toBe(200); // it really did run while the old role was committed
    const attempt = await bo.session.request('PATCH', `/organizations/members/${bo.membershipId}`, { body: { role: 'org_admin' } });
    expect(attempt.status).toBe(403);
    expect(await roleOf(bo.membershipId)).toBe('recruiter');
  });

  it('a removed member who sends a request between the delete and the commit is refused on the next one', async () => {
    const bo = await join('recruiter');
    expect((await bo.session.request('GET', '/jobs')).status).toBe(200);
    inGap('deleteById', async () => {
      expect((await bo.session.request('GET', '/jobs')).status).toBe(200);
    });
    expect((await admin.request('DELETE', `/organizations/members/${bo.membershipId}`)).status).toBeLessThan(300);
    expect((await bo.session.request('GET', '/jobs')).status).toBe(403);
  });

  it('accepting an invitation: a request made before it does not hide the new organization afterwards', async () => {
    const pat = await join('seeker');
    const invitedTo = (await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD })).organization.id;
    const invited = await createMembership(harness.mongoose, { orgId: invitedTo, userId: oid(pat.userId), role: 'recruiter', status: 'invited' });
    expect((await pat.session.request('GET', '/jobs', { orgId })).status).toBe(403); // warms the cache: one organization, a seeker
    const res = await pat.session.request('POST', `/invites/${invited.id}/accept`);
    expect(res.status).toBe(200);
    expect((await pat.session.request('GET', '/jobs', { orgId: String(invitedTo) })).status).toBe(200);
  });

  it('deleting an account drops the cached memberships of every person', async () => {
    const bo = await join('recruiter');
    expect((await bo.session.request('GET', '/jobs')).status).toBe(200);
    const res = await bo.session.request('DELETE', '/users/me', { body: { password: PASSWORD, confirm: 'DELETE' } });
    expect(res.status).toBeLessThan(300);
    let loaded = 0;
    await membershipCache.getOrLoad(bo.userId, async () => { loaded += 1; return []; });
    expect(loaded).toBe(1); // the entry was gone
  });

  it('a sign-up that joins through an invitation link sees both organizations on its first request', async () => {
    const { queues, QUEUE_NAMES } = require('../../src/queue/queues');
    const processEmail = require('../../src/queue/processors/email.processor');
    const { devOutbox } = require('../../src/lib/mailer');
    const to = 'newcomer@cache.test';
    expect((await admin.request('POST', '/organizations/invites', { body: { email: to, role: 'recruiter' } })).status).toBe(201);
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mail = jobs.filter((j) => j.data.to === to)[0];
    devOutbox.clear();
    await processEmail(mail);
    await mail.remove();
    const token = decodeURIComponent(/#invite=([^\s"]+)/.exec(devOutbox.messages().find((m) => m.to === to).text)[1]);
    const res = await harness.request('POST', '/auth/signup', { body: { name: 'New Teammate', email: to, password: PASSWORD, organizationName: 'Their Space', role: 'seeker', inviteToken: token } });
    expect(res.status).toBe(201);
    const first = await harness.request('GET', '/jobs', { token: res.body.accessToken, orgId: String(orgId) });
    expect(first.status).toBe(200);
  });
});
