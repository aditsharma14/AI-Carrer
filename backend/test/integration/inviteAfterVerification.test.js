import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg } = require('./support/factories');
const { login } = require('./support/session');

// INVITATIONS AFTER A NORMAL SIGN-UP (ADR 0037, amended by ADR 0042). An address that had no account when it was invited, and whose owner then
// signs up WITHOUT the link, gets the invitation once the address is verified, and not before: until then anybody could have typed it. An
// invitation to an existing account is likewise shown, accepted and declined only by a verified address.
const PASSWORD = 'correct-horse-battery';

describe('invitations and a verified address', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let admin;
  let orgA;
  let counter = 0;
  const db = (name) => harness.mongoose.model(name).collection;
  const invite = (email, role = 'recruiter') => admin.request('POST', '/organizations/invites', { body: { email, role } });
  const addressOf = (tag) => `${tag}${(counter += 1)}@verified.test`;

  async function mailTo(to, subject) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mine = jobs.filter((j) => j.data.to === to && (!subject || j.data.subject === subject)).sort((a, b) => b.timestamp - a.timestamp);
    if (!mine.length) return null;
    devOutbox.clear();
    await processEmail(mine[0]);
    await mine[0].remove();
    const sent = devOutbox.messages().find((m) => m.to === to);
    const found = /#(?:token|invite)=([^\s"]+)/.exec(sent.text);
    return { text: sent.text, token: found ? decodeURIComponent(found[1]) : null };
  }
  // A normal sign-up (no invitation link): the account exists, its address is not verified yet.
  async function signUp(email, extra = {}) {
    const res = await harness.request('POST', '/auth/signup', { body: { name: 'New Person', email, password: PASSWORD, organizationName: `Space ${counter}`, role: 'seeker', ...extra } });
    expect(res.status).toBe(201);
    return { email, token: res.body.accessToken, request: (method, path, opts = {}) => harness.request(method, path, { token: res.body.accessToken, orgId: res.body.organization?.id, ...opts }) };
  }
  const verify = async (email) => {
    const mail = await mailTo(email, 'Confirm your email address');
    expect(mail?.token).toBeTruthy();
    return harness.request('POST', '/auth/verify-email', { body: { token: mail.token } });
  };
  const mine = (person) => person.request('GET', '/invites');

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
    const adminSeed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgA = adminSeed.organization;
    admin = await login(harness, adminSeed);
  });

  it('an address with no account: after a normal sign-up and verification the invitation is listed, and accepting makes them active', async () => {
    const email = addressOf('later');
    expect((await invite(email, 'hiring_manager')).status).toBe(201);
    const linkToken = (await mailTo(email, undefined))?.token; // the signup link they chose not to use
    expect(linkToken).toBeTruthy();

    const person = await signUp(email);
    expect((await mine(person)).body.items).toEqual([]); // not verified: nothing is shown

    expect((await verify(email)).status).toBe(200);
    const listed = (await mine(person)).body.items;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ orgName: orgA.name, role: 'hiring_manager' });

    const accepted = await person.request('POST', `/invites/${listed[0].id}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({ orgId: String(orgA.id), role: 'hiring_manager' });
    expect((await person.request('GET', '/organizations/my-memberships')).body.map((m) => m.orgId)).toContain(String(orgA.id));
  });

  it('the invitation shows once to the administrator, and the signup link no longer works once the invitation was handed over', async () => {
    const email = addressOf('once');
    await invite(email);
    const linkToken = (await mailTo(email, undefined)).token;
    const person = await signUp(email);
    await verify(email);
    const pending = (await admin.request('GET', '/organizations/invites')).body.items.filter((i) => i.email === email);
    expect(pending).toHaveLength(1);
    const again = await harness.request('POST', '/auth/signup', { body: { name: 'Someone Else', email: addressOf('other'), password: PASSWORD, organizationName: 'Elsewhere', role: 'seeker', inviteToken: linkToken } });
    expect(again.status).toBe(400);
    expect((await mine(person)).body.items).toHaveLength(1);
  });

  it('an invitation to an existing account is not shown, accepted or declined until that address is verified', async () => {
    const email = addressOf('squat');
    const person = await signUp(email); // someone who typed the address; nothing proves it is theirs
    expect((await invite(email)).status).toBe(201);
    expect((await mine(person)).body.items).toEqual([]);
    const membership = await db('Membership').findOne({ status: 'invited' });
    expect(membership).toBeTruthy();
    expect((await person.request('POST', `/invites/${membership._id}/accept`)).status).toBe(404);
    expect((await person.request('POST', `/invites/${membership._id}/decline`)).status).toBe(404);
    expect((await db('Membership').findOne({ _id: membership._id })).status).toBe('invited');

    expect((await verify(email)).status).toBe(200);
    expect((await mine(person)).body.items).toHaveLength(1);
    expect((await person.request('POST', `/invites/${membership._id}/accept`)).status).toBe(200);
  });

  it("verifying one address hands over only that address's invitations, never a cancelled or an expired one", async () => {
    const mine1 = addressOf('mine');
    const other = addressOf('other');
    const cancelled = addressOf('cancelled');
    const expired = addressOf('expired');
    for (const email of [mine1, other, cancelled, expired]) await invite(email);
    const toCancel = await db('OrgInvite').findOne({ email: cancelled });
    expect((await admin.request('DELETE', `/organizations/invites/${toCancel._id}`)).status).toBe(204);
    await db('OrgInvite').updateOne({ email: expired }, { $set: { expiresAt: new Date(Date.now() - 1000) } });

    const person = await signUp(mine1);
    await verify(mine1);
    expect((await mine(person)).body.items).toHaveLength(1);
    const cancelledPerson = await signUp(cancelled);
    await verify(cancelled);
    expect((await mine(cancelledPerson)).body.items).toEqual([]);
    const expiredPerson = await signUp(expired);
    await verify(expired);
    expect((await mine(expiredPerson)).body.items).toEqual([]);
    expect(await db('OrgInvite').countDocuments({ email: other, status: 'pending' })).toBe(1); // somebody else's: untouched
  });

  it('a sign-up with the link still joins at once, as before', async () => {
    const email = addressOf('link');
    await invite(email);
    const token = (await mailTo(email, undefined)).token;
    const res = await harness.request('POST', '/auth/signup', { body: { name: 'Link Person', email, password: PASSWORD, organizationName: 'Their Space', role: 'seeker', inviteToken: token } });
    expect(res.status).toBe(201);
    expect(await db('Membership').countDocuments({ orgId: orgA.id, status: 'active', role: 'recruiter' })).toBe(1);
  });

  describe('the hand-over is audited (ADR 0042)', () => {
    const handedOver = () => db('AuditLog').find({ action: 'invite.handed_over' }).toArray();

    it('verifying the address writes one invite.handed_over entry for the invitation that was really handed over, with no address and no token in it, and looking again writes no second', async () => {
      const email = addressOf('audited');
      await invite(email, 'hiring_manager');
      const person = await signUp(email);
      await verify(email);
      await mine(person);
      await mine(person); // the retry path in listMine finds nothing left to hand over

      const rows = await handedOver();
      expect(rows).toHaveLength(1);
      const membership = await db('Membership').findOne({ status: 'invited' });
      expect(String(rows[0].orgId)).toBe(String(orgA.id));
      expect(String(rows[0].targetId)).toBe(String(membership._id));
      expect(rows[0].targetType).toBe('Membership');
      expect(String(rows[0].actorUserId)).toBe(String(membership.userId)); // the person whose verification handed it over
      expect(rows[0].metadata).toEqual({ role: 'hiring_manager' });
      const text = JSON.stringify(rows[0]);
      expect(text).not.toContain(email);
      expect(text).not.toMatch(/token/i);
    });

    it('nothing is audited when the person already belongs to the organization', async () => {
      const email = addressOf('member');
      await invite(email);
      const person = await signUp(email);
      const user = await db('User').findOne({ email });
      await db('Membership').insertOne({ orgId: orgA.id, userId: user._id, role: 'recruiter', status: 'active', invitedBy: null, createdAt: new Date(), updatedAt: new Date() });
      await verify(email);
      expect(await handedOver()).toHaveLength(0);
      expect((await mine(person)).body.items).toEqual([]);
    });
  });
});
