import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, createOrganization, createMembership } = require('./support/factories');

// The organization a person last worked in is remembered by the server, so a browser that has never seen them opens the right one.
const PASSWORD = 'correct-horse-battery';

describe('the last organization a person worked in', () => {
  let harness;
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => harness.stop());
  beforeEach(async () => harness.reset());

  async function twoOrgs() {
    const seed = await createUserWithOrg(harness.mongoose, { role: 'recruiter', password: PASSWORD, name: 'Rae' });
    const other = await createOrganization(harness.mongoose, { name: 'Second' });
    await createMembership(harness.mongoose, { orgId: other.id, userId: seed.user.id, role: 'recruiter' });
    const res = await harness.request('POST', '/auth/login', { body: { email: seed.user.email, password: PASSWORD } });
    return { seed, other, token: res.body.accessToken, me: res.body.user };
  }

  it('is null until a choice is made, then comes back on the next login from anywhere', async () => {
    const { seed, other, token, me } = await twoOrgs();
    expect(me.lastOrgId).toBeNull();
    const set = await harness.request('PATCH', '/users/me', { token, body: { lastOrgId: String(other.id) } });
    expect(set.status).toBe(200);
    const again = await harness.request('POST', '/auth/login', { body: { email: seed.user.email, password: PASSWORD } });
    expect(again.body.user.lastOrgId).toBe(String(other.id));
  });

  it('cannot be set to an organization the person does not belong to', async () => {
    const { token } = await twoOrgs();
    const stranger = await createOrganization(harness.mongoose, { name: 'Not mine' });
    const res = await harness.request('PATCH', '/users/me', { token, body: { lastOrgId: String(stranger.id) } });
    expect(res.status).toBe(400);
  });

  it('cannot be set to an organization the person is only invited to, or was removed from', async () => {
    const { seed, token } = await twoOrgs();
    const invitedTo = await createOrganization(harness.mongoose, { name: 'Only invited' });
    await createMembership(harness.mongoose, { orgId: invitedTo.id, userId: seed.user.id, role: 'recruiter', status: 'invited' });
    const refused = await harness.request('PATCH', '/users/me', { token, body: { lastOrgId: String(invitedTo.id) } });
    expect(refused.status).toBe(400);
    const left = await createOrganization(harness.mongoose, { name: 'Left' });
    const m = await createMembership(harness.mongoose, { orgId: left.id, userId: seed.user.id, role: 'recruiter' });
    expect((await harness.request('PATCH', '/users/me', { token, body: { lastOrgId: String(left.id) } })).status).toBe(200);
    await harness.mongoose.connection.collection('memberships').deleteOne({ _id: m.id });
    const again = await harness.request('PATCH', '/users/me', { token, body: { lastOrgId: String(left.id) } });
    expect(again.status).toBe(400);
    // Removed from the organization it last worked in, the person still gets the organizations they belong to, and what the server
    // remembered is not an organization they can enter: the memberships list is the only thing that lets them in.
    const list = await harness.request('GET', '/organizations/my-memberships', { token });
    expect(list.body.map((x) => String(x.orgId))).not.toContain(String(left.id));
  });

  it('is saved by the same transaction that accepts an invitation, so a refused acceptance leaves it alone', async () => {
    const admin = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada' });
    const guest = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Gus' });
    const m = await createMembership(harness.mongoose, { orgId: admin.organization.id, userId: guest.user.id, role: 'recruiter', status: 'invited' });
    const login = await harness.request('POST', '/auth/login', { body: { email: guest.user.email, password: PASSWORD } });
    // The address is not verified here, so the acceptance is refused and nothing about the person may change.
    await harness.mongoose.connection.collection('users').updateOne({ _id: guest.user.id }, { $set: { emailVerifiedAt: null } });
    const refused = await harness.request('POST', `/invites/${m.id}/accept`, { token: login.body.accessToken });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect((await harness.mongoose.model('User').findById(guest.user.id)).lastOrgId).toBeNull();
  });

  it('is set to the organization joined by accepting an invitation or signing up from one', async () => {
    const admin = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada' });
    const login = await harness.request('POST', '/auth/login', { body: { email: admin.user.email, password: PASSWORD } });
    const invited = await harness.request('POST', '/organizations/invites', { token: login.body.accessToken, orgId: admin.organization.id, body: { email: 'new@last-org.test', role: 'recruiter' } });
    expect(invited.status).toBeLessThan(300);
    const { devOutbox } = require('../../src/lib/mailer');
    const { queues, QUEUE_NAMES } = require('../../src/queue/queues');
    const processEmail = require('../../src/queue/processors/email.processor');
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 50);
    devOutbox.clear();
    await processEmail(jobs.find((j) => j.data.to === 'new@last-org.test'));
    const text = devOutbox.messages().find((m) => m.to === 'new@last-org.test').text;
    const inviteToken = decodeURIComponent(/#invite=([^\s"]+)/.exec(text)[1]);
    const res = await harness.request('POST', '/auth/signup', { body: { name: 'Newcomer', email: 'new@last-org.test', password: PASSWORD, organizationName: 'Newcomer space', role: 'seeker', inviteToken } });
    expect(res.status).toBe(201);
    expect(res.body.user.lastOrgId).toBe(String(admin.organization.id));
  });
});
