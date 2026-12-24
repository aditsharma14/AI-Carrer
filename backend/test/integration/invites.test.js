import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership } = require('./support/factories');
const { login } = require('./support/session');

// INVITES (ADR 0037). An invitation is answered by the person it is for, and only accepting makes them active:
//   - an address with an account gets an invited membership that they list, accept or decline themselves;
//   - an address with no account gets a single-use, expiring signup link, stored only as a hash;
//   - the inviter gets the same answer for both, and an administrator can cancel either kind.
const PASSWORD = 'correct-horse-battery';
const DAY = 24 * 3600 * 1000;

describe('invitations (TD: invited members could never become active)', () => {
  let harness;
  let ObjectId;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let counter = 0;
  let admin; // org_admin of Org A, signed in
  let orgA;
  let recruiter; // an existing recruiter of A (not an administrator)
  let outsider; // the administrator of another organization
  const db = (name) => harness.mongoose.model(name).collection;
  const invite = (session, email, role = 'recruiter') => session.request('POST', '/organizations/invites', { body: { email, role } });

  // A person with an account and their own personal workspace, signed in. Their email is returned so an admin can invite it.
  async function person(name = 'Pat') {
    counter += 1;
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: `${name} ${counter}`, email: `pat${counter}@invites.test` });
    // An invitation is for a verified address (ADR 0042): these people have proven theirs.
    await db('User').updateOne({ _id: seed.user.id }, { $set: { emailVerifiedAt: new Date() } });
    return { ...(await login(harness, seed)), email: seed.user.email, seed };
  }
  // Runs the queued invite email the way a worker would and returns the signup token in its link (null: none queued).
  async function takeInviteToken(to) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mine = jobs.filter((j) => j.data.to === to).sort((a, b) => b.timestamp - a.timestamp);
    if (!mine.length) return { token: null, text: null };
    devOutbox.clear();
    await processEmail(mine[0]);
    await mine[0].remove();
    const sent = devOutbox.messages().find((m) => m.to === to);
    const found = /#invite=([^\s"]+)/.exec(sent.text);
    return { token: found ? decodeURIComponent(found[1]) : null, text: sent.text };
  }
  const signupWith = (email, inviteToken) => harness.request('POST', '/auth/signup', { body: { name: 'New Teammate', email, password: PASSWORD, organizationName: 'Teammate Space', role: 'seeker', ...(inviteToken ? { inviteToken } : {}) } });
  const mine = (session) => session.request('GET', '/invites');

  beforeAll(async () => {
    harness = await startHarness();
    ObjectId = harness.mongoose.Types.ObjectId;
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
    const recruiterUser = await createUser(harness.mongoose, { password: PASSWORD, name: 'Rae Recruiter' });
    await createMembership(harness.mongoose, { orgId: orgA.id, userId: recruiterUser.id, role: 'recruiter' });
    recruiter = await login(harness, { user: recruiterUser, organization: orgA });
    outsider = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Other Admin' }));
  });

  describe('an address with an account', () => {
    it('is listed for that person only, and does not make them active until they accept', async () => {
      const pat = await person();
      const other = await person('Quinn');
      expect((await invite(admin, pat.email)).status).toBe(201);

      const list = await mine(pat);
      expect(list.status).toBe(200);
      expect(list.body.items).toHaveLength(1);
      expect(list.body.items[0]).toMatchObject({ orgName: orgA.name, role: 'recruiter' });
      expect(JSON.stringify(list.body)).not.toContain(admin.userId); // names the inviter, not their id
      expect((await mine(other)).body.items).toEqual([]);

      // Invited is not active: the organization is closed to them.
      expect((await pat.request('GET', '/organizations/settings', { orgId: orgA.id })).status).toBe(403);
      expect((await pat.request('GET', '/organizations/my-memberships')).body.map((m) => m.orgId)).not.toContain(String(orgA.id));
    });

    it('accepting makes them active in that organization with the invited role', async () => {
      const pat = await person();
      await invite(admin, pat.email, 'hiring_manager');
      const [item] = (await mine(pat)).body.items;
      const accepted = await pat.request('POST', `/invites/${item.id}/accept`);
      expect(accepted.status).toBe(200);
      expect(accepted.body).toMatchObject({ orgId: String(orgA.id), role: 'hiring_manager' });

      const memberships = (await pat.request('GET', '/organizations/my-memberships')).body;
      expect(memberships.find((m) => m.orgId === String(orgA.id)).role).toBe('hiring_manager');
      expect((await pat.request('GET', '/organizations/settings', { orgId: orgA.id })).status).toBe(200);
      expect((await mine(pat)).body.items).toEqual([]);
      const row = await db('Membership').findOne({ orgId: new ObjectId(String(orgA.id)), userId: new ObjectId(pat.userId) });
      expect(row.status).toBe('active');
      expect(await db('AuditLog').countDocuments({ action: 'invite.accepted' })).toBe(1);
    });

    it('declining removes the invitation and leaves them outside', async () => {
      const pat = await person();
      await invite(admin, pat.email);
      const [item] = (await mine(pat)).body.items;
      expect((await pat.request('POST', `/invites/${item.id}/decline`)).status).toBe(204);
      expect((await mine(pat)).body.items).toEqual([]);
      expect((await pat.request('POST', `/invites/${item.id}/accept`)).status).toBe(404);
      expect((await pat.request('GET', '/organizations/settings', { orgId: orgA.id })).status).toBe(403);
      expect(await db('AuditLog').countDocuments({ action: 'invite.declined' })).toBe(1);
    });

    it("another person's invitation cannot be seen, accepted or declined", async () => {
      const pat = await person();
      const quinn = await person('Quinn');
      await invite(admin, pat.email);
      const [item] = (await mine(pat)).body.items;
      expect((await quinn.request('POST', `/invites/${item.id}/accept`)).status).toBe(404);
      expect((await quinn.request('POST', `/invites/${item.id}/decline`)).status).toBe(404);
      expect((await quinn.request('GET', '/organizations/settings', { orgId: orgA.id })).status).toBe(403);
      // still pending for its owner
      expect((await mine(pat)).body.items).toHaveLength(1);
      expect((await pat.request('POST', `/invites/${item.id}/accept`)).status).toBe(200);
    });

    it('an invitation older than its lifetime is neither listed nor acceptable', async () => {
      const pat = await person();
      await invite(admin, pat.email);
      const [item] = (await mine(pat)).body.items;
      await db('Membership').updateOne({ _id: new ObjectId(item.id) }, { $set: { createdAt: new Date(Date.now() - 8 * DAY), updatedAt: new Date(Date.now() - 8 * DAY) } });
      expect((await mine(pat)).body.items).toEqual([]);
      expect((await pat.request('POST', `/invites/${item.id}/accept`)).status).toBe(404);
      expect((await pat.request('GET', '/organizations/settings', { orgId: orgA.id })).status).toBe(403);
    });

    it('two accepts at once make exactly one active membership', async () => {
      const pat = await person();
      await invite(admin, pat.email);
      const [item] = (await mine(pat)).body.items;
      const results = await Promise.all([pat.request('POST', `/invites/${item.id}/accept`), pat.request('POST', `/invites/${item.id}/accept`)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
      expect(await db('Membership').countDocuments({ orgId: new ObjectId(String(orgA.id)), userId: new ObjectId(pat.userId) })).toBe(1);
      expect(await db('AuditLog').countDocuments({ action: 'invite.accepted' })).toBe(1);
    });

    it('an accept and a decline at once leave one consistent outcome', async () => {
      const pat = await person();
      await invite(admin, pat.email);
      const [item] = (await mine(pat)).body.items;
      const [a, d] = await Promise.all([pat.request('POST', `/invites/${item.id}/accept`), pat.request('POST', `/invites/${item.id}/decline`)]);
      const rows = await db('Membership').find({ orgId: new ObjectId(String(orgA.id)), userId: new ObjectId(pat.userId) }).toArray();
      if (a.status === 200) {
        expect(d.status).toBe(404);
        expect(rows.map((r) => r.status)).toEqual(['active']);
      } else {
        expect(d.status).toBe(204);
        expect(rows).toEqual([]);
      }
    });
  });

  describe('the inviter', () => {
    it('gets the same answer for an address with an account, one without, a current member and themselves', async () => {
      const pat = await person();
      const emailOf = async (session) => (await db('User').findOne({ _id: new ObjectId(session.userId) })).email;
      const answers = [];
      for (const email of [pat.email, 'nobody-at-all@invites.test', await emailOf(recruiter), await emailOf(admin)]) {
        const r = await invite(admin, email);
        answers.push({ status: r.status, body: r.body });
      }
      expect(answers.every((a) => a.status === 201)).toBe(true);
      expect(new Set(answers.map((a) => JSON.stringify(a.body))).size).toBe(1);
      // a current member's role is untouched and nobody gained a second membership
      expect((await db('Membership').findOne({ userId: new ObjectId(recruiter.userId), orgId: new ObjectId(String(orgA.id)) })).status).toBe('active');
    });

    it('says what happened: the address is invited, unless the person already belongs, and not that an account may exist', async () => {
      const res = await invite(admin, 'someone-new@invites.test');
      expect(res.status).toBe(201);
      expect(res.body.message).not.toMatch(/account exists/i); // an address with no account is invited too, by a signup link
      expect(res.body.message).toMatch(/invited/i);
      expect(res.body.message).toMatch(/already belongs/i);
    });

    it('sees pending invitations by address and role, with nothing that tells an account from none', async () => {
      const pat = await person();
      await invite(admin, pat.email, 'hiring_manager');
      await invite(admin, 'new-hire@invites.test', 'recruiter');
      const res = await admin.request('GET', '/organizations/invites');
      expect(res.status).toBe(200);
      expect(res.body.items.map((i) => [i.email, i.role]).sort()).toEqual([[pat.email, 'hiring_manager'], ['new-hire@invites.test', 'recruiter']].sort());
      for (const item of res.body.items) expect(Object.keys(item).sort()).toEqual(['email', 'expiresAt', 'id', 'invitedAt', 'invitedById', 'role']);
      // the team list no longer shows an invited account by name
      const team = await admin.request('GET', '/organizations/members');
      expect(team.body.map((m) => m.status)).not.toContain('invited');
    });

    it('can cancel either kind, and a recruiter or another organization cannot', async () => {
      const pat = await person();
      await invite(admin, pat.email);
      await invite(admin, 'new-hire@invites.test');
      const { token } = await takeInviteToken('new-hire@invites.test');
      const items = (await admin.request('GET', '/organizations/invites')).body.items;
      expect(items).toHaveLength(2);

      expect((await recruiter.request('DELETE', `/organizations/invites/${items[0].id}`, { orgId: orgA.id })).status).toBe(403);
      expect((await outsider.request('DELETE', `/organizations/invites/${items[0].id}`)).status).toBe(404);
      expect((await outsider.request('GET', '/organizations/invites')).body.items).toEqual([]);

      for (const item of items) expect((await admin.request('DELETE', `/organizations/invites/${item.id}`)).status).toBe(204);
      expect((await admin.request('GET', '/organizations/invites')).body.items).toEqual([]);
      expect((await mine(pat)).body.items).toEqual([]);
      expect((await signupWith('new-hire@invites.test', token)).status).toBe(400); // the cancelled link is dead
      expect(await db('AuditLog').countDocuments({ action: 'invite.cancelled' })).toBe(2);
      expect((await admin.request('DELETE', `/organizations/invites/${items[0].id}`)).status).toBe(404); // not twice
    });

    it('inviting the same address again replaces the pending invitation instead of adding another', async () => {
      await invite(admin, 'new-hire@invites.test');
      await invite(admin, 'new-hire@invites.test', 'hiring_manager');
      const items = (await admin.request('GET', '/organizations/invites')).body.items;
      expect(items).toHaveLength(1);
      expect(items[0].role).toBe('hiring_manager');
    });
  });

  describe('an address with no account', () => {
    it('gets a signup link; signing up with it makes them active in the organization at the invited role, and the link works once', async () => {
      expect((await invite(admin, 'new-hire@invites.test', 'hiring_manager')).status).toBe(201);
      const { token, text } = await takeInviteToken('new-hire@invites.test');
      expect(token).toBeTruthy();
      expect(text).toContain('/signup#invite=');

      const res = await signupWith('new-hire@invites.test', token);
      expect(res.status).toBe(201);
      const userId = new ObjectId(res.body.user.id);
      expect(res.body.joinedOrgId).toBe(String(orgA.id)); // the client opens the organization they were invited to (P2-03)
      expect((await db('Membership').findOne({ userId, orgId: new ObjectId(String(orgA.id)) })).status).toBe('active');
      expect((await db('Membership').findOne({ userId, orgId: new ObjectId(String(orgA.id)) })).role).toBe('hiring_manager');
      expect(res.body.user.emailVerified).toBe(true); // the link proved the mailbox
      const memberships = (await harness.request('GET', '/organizations/my-memberships', { token: res.body.accessToken })).body;
      expect(memberships.map((m) => m.role).sort()).toEqual(['hiring_manager', 'seeker']);

      const again = await signupWith('someone-else@invites.test', token);
      expect(again.status).toBe(400);
      expect(again.body.code).toBe('INVALID_TOKEN');
      expect(await db('User').countDocuments({ email: 'someone-else@invites.test' })).toBe(0);
    });

    it('the link can be read before signing up: the address, the organization and the role it was sent for (P2-13)', async () => {
      await invite(admin, 'new-hire@invites.test', 'hiring_manager');
      const { token } = await takeInviteToken('new-hire@invites.test');
      const preview = await harness.request('POST', '/auth/invitation', { body: { inviteToken: token } });
      expect(preview.status).toBe(200);
      expect(preview.body).toEqual({ email: 'new-hire@invites.test', orgName: orgA.name, role: 'hiring_manager' });
      // reading it spends nothing: the same link still signs up
      expect((await signupWith('new-hire@invites.test', token)).status).toBe(201);
      // a used, a made-up and a malformed link all answer the same way
      for (const bad of [token, `${'a'.repeat(24)}.${'B'.repeat(43)}`, 'not-a-link-at-all-1234']) {
        const res = await harness.request('POST', '/auth/invitation', { body: { inviteToken: bad } });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('INVALID_TOKEN');
      }
    });

    it('stores only a hash of the token', async () => {
      await invite(admin, 'new-hire@invites.test');
      const { token } = await takeInviteToken('new-hire@invites.test');
      const rows = await db('OrgInvite').find({}).toArray();
      expect(rows).toHaveLength(1);
      expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
      const secret = token.split('.')[1];
      expect(JSON.stringify(rows[0])).not.toContain(secret);
    });

    it('an expired link is refused and creates no account', async () => {
      await invite(admin, 'new-hire@invites.test');
      const { token } = await takeInviteToken('new-hire@invites.test');
      await db('OrgInvite').updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const res = await signupWith('new-hire@invites.test', token);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_TOKEN');
      expect(await db('User').countDocuments({ email: 'new-hire@invites.test' })).toBe(0);
    });

    it('a link used for another address, a malformed link and an unknown link all give the same refusal and spend nothing', async () => {
      await invite(admin, 'new-hire@invites.test');
      const { token } = await takeInviteToken('new-hire@invites.test');
      const refusals = [];
      for (const [email, t] of [['intruder@invites.test', token], ['new-hire@invites.test', 'not-a-token'], ['new-hire@invites.test', `${new ObjectId()}.${'a'.repeat(43)}`]]) {
        const r = await signupWith(email, t);
        refusals.push([r.status, r.body.code, r.body.message]);
      }
      expect(new Set(refusals.map((r) => JSON.stringify(r))).size).toBe(1);
      expect(refusals[0][0]).toBe(400);
      // the wrong attempts did not use the link up
      expect((await signupWith('new-hire@invites.test', token)).status).toBe(201);
    });

    it('two sign-ups with the same link at once make one account and one membership', async () => {
      await invite(admin, 'new-hire@invites.test');
      const { token } = await takeInviteToken('new-hire@invites.test');
      const results = await Promise.all([signupWith('new-hire@invites.test', token), signupWith('new-hire@invites.test', token)]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.every((r) => r.status < 500)).toBe(true);
      expect(await db('User').countDocuments({ email: 'new-hire@invites.test' })).toBe(1);
      expect(await db('Membership').countDocuments({ orgId: new ObjectId(String(orgA.id)), role: 'recruiter' })).toBe(2); // the seeded recruiter and the new one
    });

    it('an ordinary sign-up with no link still works and joins nothing', async () => {
      await invite(admin, 'new-hire@invites.test');
      const res = await signupWith('new-hire@invites.test');
      expect(res.status).toBe(201);
      const memberships = (await harness.request('GET', '/organizations/my-memberships', { token: res.body.accessToken })).body;
      expect(memberships).toHaveLength(1);
    });
  });
});
