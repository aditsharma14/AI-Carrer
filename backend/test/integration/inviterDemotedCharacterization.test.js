import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership } = require('./support/factories');
const { login } = require('./support/session');

// CHARACTERIZATION, not a requirement: what happens today to an invitation whose sender is later demoted or removed. These tests pin the
// CURRENT behaviour so that a decision to change it (a proposal is in the Phase 1 follow-up report) shows up as a deliberate test change.
const PASSWORD = 'correct-horse-battery';

describe('an invitation sent by an administrator who is then demoted or removed (current behaviour)', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let ada;
  let bo;
  let boUser;
  let orgId;
  let boMembershipId;
  const db = (name) => harness.mongoose.model(name).collection;
  const invite = (email, role) => bo.request('POST', '/organizations/invites', { body: { email, role } });

  async function linkToken(to) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mail = jobs.filter((j) => j.data.to === to)[0];
    devOutbox.clear();
    await processEmail(mail);
    await mail.remove();
    return decodeURIComponent(/#invite=([^\s"]+)/.exec(devOutbox.messages().find((m) => m.to === to).text)[1]);
  }

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    processEmail = require('../../src/queue/processors/email.processor');
    ({ devOutbox } = require('../../src/lib/mailer'));
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    for (const queue of Object.values(queues)) await queue.obliterate({ force: true });
    const seed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    boUser = await createUser(harness.mongoose, { password: PASSWORD, name: 'Bo Admin' });
    boMembershipId = String((await createMembership(harness.mongoose, { orgId, userId: boUser.id, role: 'org_admin' })).id);
    ada = await login(harness, seed);
    bo = await login(harness, { user: boUser, organization: { id: orgId } });
  });

  const demote = () => ada.request('PATCH', `/organizations/members/${boMembershipId}`, { body: { role: 'recruiter' } });
  const removeBo = () => ada.request('DELETE', `/organizations/members/${boMembershipId}`);

  it('a signup link for an administrator role stays valid after the sender is demoted: the new person joins as org_admin', async () => {
    const email = 'link-admin@char.test';
    expect((await invite(email, 'org_admin')).status).toBe(201);
    const token = await linkToken(email);
    expect((await demote()).status).toBe(200);
    expect((await db('OrgInvite').findOne({ email })).status).toBe('pending'); // nothing marks it
    const res = await harness.request('POST', '/auth/signup', { body: { name: 'New Admin', email, password: PASSWORD, organizationName: 'Their Space', role: 'seeker', inviteToken: token } });
    expect(res.status).toBe(201);
    const user = await db('User').findOne({ email });
    expect((await db('Membership').findOne({ orgId: orgId, userId: user._id })).role).toBe('org_admin');
  });

  it('an invitation to an existing account stays pending after the sender is removed, and accepting it still works', async () => {
    const pat = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Pat Person' });
    await db('User').updateOne({ _id: pat.user.id }, { $set: { emailVerifiedAt: new Date() } });
    expect((await invite(pat.user.email, 'org_admin')).status).toBe(201);
    expect((await removeBo()).status).toBeLessThan(300);
    const row = await db('Membership').findOne({ userId: pat.user.id, status: 'invited' });
    expect(row).toBeTruthy(); // still there, and `invitedBy` still names the removed person
    expect(String(row.invitedBy)).toBe(String(boUser.id));
    const session = await login(harness, pat);
    expect((await session.request('POST', `/invites/${row._id}/accept`)).status).toBe(200);
    expect((await db('Membership').findOne({ _id: row._id })).role).toBe('org_admin');
  });
});
