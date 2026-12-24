import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership } = require('./support/factories');
const { login } = require('./support/session');
const membershipRepository = require('../../src/modules/identity/membership.repository');

// WHEN SOMEONE LOSES org:manage THEIR PENDING INVITATIONS ARE WITHDRAWN, IN THE SAME TRANSACTION (ADR 0040, 0041).
// "Loses" = demoted, removed, or the account is deleted (there is no suspend path in the application). Before this rule an invitation outlived
// its sender: a signup link for an administrator stayed valid, and an invited membership could still be accepted. Accepting, signing up with a
// link and handing an invitation over to a verified address now take the same organization lock and re-read the invitation inside their
// transaction, so each of them either commits before the demotion or is refused.
//  - "forced" tests hold the demotion open (written, not committed) so the second request provably starts while it is in flight.
const PASSWORD = 'correct-horse-battery';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('an invitation does not outlive the administrator who sent it', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let orgInviteService;
  let ada;
  let adaId;
  let bo;
  let boUser;
  let orgId;
  let boMembershipId;
  let counter = 0;
  const db = (name) => harness.mongoose.model(name).collection;
  const oid = (hex) => harness.mongoose.Types.ObjectId.createFromHexString(String(hex));
  const inviteBy = (who, email, role) => who.request('POST', '/organizations/invites', { body: { email, role } });
  const demote = () => ada.request('PATCH', `/organizations/members/${boMembershipId}`, { body: { role: 'recruiter' } });
  const removeBo = () => ada.request('DELETE', `/organizations/members/${boMembershipId}`);
  const signupWith = (email, token) => harness.request('POST', '/auth/signup', { body: { name: 'New Person', email, password: PASSWORD, organizationName: `Their Space ${(counter += 1)}`, role: 'seeker', inviteToken: token } });

  async function linkToken(to) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mail = jobs.filter((j) => j.data.to === to)[0];
    devOutbox.clear();
    await processEmail(mail);
    await mail.remove();
    return decodeURIComponent(/#invite=([^\s"]+)/.exec(devOutbox.messages().find((m) => m.to === to).text)[1]);
  }

  /** A person with an account whose address is verified: the kind of person an invited membership is made for. */
  async function verifiedPerson(name) {
    counter += 1;
    const person = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: `${name} ${counter}` });
    await db('User').updateOne({ _id: oid(person.user.id) }, { $set: { emailVerifiedAt: new Date() } });
    return person;
  }
  const invitedRow = (userId) => db('Membership').findOne({ userId: oid(userId), orgId: oid(orgId), status: 'invited' });

  /** Holds a repository method after it has written (the transaction is open, nothing committed) until release() is called. */
  function hold(method) {
    const original = membershipRepository[method].bind(membershipRepository);
    let release = () => {};
    const open = new Promise((r) => (release = r));
    let reach = () => {};
    const reached = new Promise((r) => (reach = r));
    vi.spyOn(membershipRepository, method).mockImplementation(async (...args) => {
      const result = await original(...args);
      reach();
      await open;
      return result;
    });
    return { reached, release };
  }

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    processEmail = require('../../src/queue/processors/email.processor');
    ({ devOutbox } = require('../../src/lib/mailer'));
    orgInviteService = require('../../src/modules/identity/orgInvite.service');
  });
  afterAll(async () => {
    await harness.stop();
  });
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await harness.reset();
    for (const queue of Object.values(queues)) await queue.obliterate({ force: true });
    const seed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    adaId = seed.user.id;
    boUser = await createUser(harness.mongoose, { password: PASSWORD, name: 'Bo Admin' });
    boMembershipId = String((await createMembership(harness.mongoose, { orgId, userId: boUser.id, role: 'org_admin' })).id);
    ada = await login(harness, seed);
    bo = await login(harness, { user: boUser, organization: { id: orgId } });
  });
  const invite = (email, role) => inviteBy(bo, email, role);

  describe('what is withdrawn', () => {
    it('a demotion cancels the signup links and deletes the invited memberships the person sent, and nothing else', async () => {
      const pat = await verifiedPerson('Pat');
      expect((await invite('link-one@wd.test', 'org_admin')).status).toBe(201);
      expect((await invite(pat.user.email, 'recruiter')).status).toBe(201);
      expect((await inviteBy(ada, 'adas@wd.test', 'recruiter')).status).toBe(201);
      const token = await linkToken('link-one@wd.test');
      expect((await demote()).status).toBe(200);
      expect((await db('OrgInvite').findOne({ email: 'link-one@wd.test' })).status).toBe('cancelled');
      expect(await invitedRow(pat.user.id)).toBeNull();
      expect((await db('OrgInvite').findOne({ email: 'adas@wd.test' })).status).toBe('pending'); // Ada's own invitation stays
      expect((await signupWith('link-one@wd.test', token)).status).toBe(400); // the link no longer works
      expect(await db('User').findOne({ email: 'link-one@wd.test' })).toBeNull();
    });

    it('removing the person withdraws them too', async () => {
      const pat = await verifiedPerson('Pat');
      expect((await invite('link-two@wd.test', 'org_admin')).status).toBe(201);
      expect((await invite(pat.user.email, 'org_admin')).status).toBe(201);
      expect((await removeBo()).status).toBeLessThan(300);
      expect((await db('OrgInvite').findOne({ email: 'link-two@wd.test' })).status).toBe('cancelled');
      expect(await invitedRow(pat.user.id)).toBeNull();
    });

    it('an administrator who demotes themselves (another one is left) withdraws their own invitations', async () => {
      expect((await invite('self@wd.test', 'org_admin')).status).toBe(201);
      expect((await bo.request('PATCH', `/organizations/members/${boMembershipId}`, { body: { role: 'hiring_manager' } })).status).toBe(200);
      expect((await db('OrgInvite').findOne({ email: 'self@wd.test' })).status).toBe('cancelled');
    });

    it('an invitation another administrator has since re-sent belongs to that administrator and stays', async () => {
      const pat = await verifiedPerson('Pat');
      expect((await invite('resent@wd.test', 'recruiter')).status).toBe(201);
      expect((await invite(pat.user.email, 'recruiter')).status).toBe(201);
      expect((await inviteBy(ada, 'resent@wd.test', 'hiring_manager')).status).toBe(201);
      expect((await inviteBy(ada, pat.user.email, 'hiring_manager')).status).toBe(201);
      expect((await demote()).status).toBe(200);
      const link = await db('OrgInvite').findOne({ email: 'resent@wd.test' });
      expect(link.status).toBe('pending');
      expect(String(link.invitedBy)).toBe(String(adaId));
      const row = await invitedRow(pat.user.id);
      expect(row?.role).toBe('hiring_manager');
      expect(String(row.invitedBy)).not.toBe(String(boUser.id));
      const session = await login(harness, pat);
      expect((await session.request('POST', `/invites/${row._id}/accept`)).status).toBe(200);
    });

    it('changing the role of someone who sent nothing, or between roles that both manage, withdraws nothing', async () => {
      expect((await invite('stays@wd.test', 'recruiter')).status).toBe(201);
      const cy = await createUser(harness.mongoose, { password: PASSWORD, name: 'Cy Recruiter' });
      const cyMembership = await createMembership(harness.mongoose, { orgId, userId: cy.id, role: 'recruiter' });
      expect((await ada.request('PATCH', `/organizations/members/${cyMembership.id}`, { body: { role: 'hiring_manager' } })).status).toBe(200);
      expect((await db('OrgInvite').findOne({ email: 'stays@wd.test' })).status).toBe('pending');
    });

    it('is audited as invite.withdrawn with the roles and a count, never the address or the link', async () => {
      const pat = await verifiedPerson('Pat');
      expect((await invite('audit-a@wd.test', 'org_admin')).status).toBe(201);
      expect((await invite('audit-b@wd.test', 'recruiter')).status).toBe(201);
      expect((await invite(pat.user.email, 'recruiter')).status).toBe(201);
      expect((await demote()).status).toBe(200);
      const entries = await db('AuditLog').find({ orgId: oid(orgId), action: 'invite.withdrawn' }).toArray();
      expect(entries).toHaveLength(1);
      expect(entries[0].metadata).toEqual({ count: 3, roles: { org_admin: 1, recruiter: 2 } });
      const text = JSON.stringify(entries[0]);
      expect(text).not.toMatch(/wd\.test|@|#invite|token/i);
    });

    it('writes no invite.withdrawn when there was nothing to withdraw', async () => {
      expect((await demote()).status).toBe(200);
      expect(await db('AuditLog').countDocuments({ action: 'invite.withdrawn' })).toBe(0);
    });
  });

  describe('deleting the account', () => {
    it('withdraws the invitations the person sent, in every organization, and the links stop working', async () => {
      const pat = await verifiedPerson('Pat');
      expect((await invite('del-link@wd.test', 'org_admin')).status).toBe(201);
      expect((await invite(pat.user.email, 'org_admin')).status).toBe(201);
      const token = await linkToken('del-link@wd.test');
      const res = await bo.request('DELETE', '/users/me', { body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(res.status).toBe(200);
      expect(await db('OrgInvite').findOne({ email: 'del-link@wd.test', status: 'pending' })).toBeNull(); // deleted with the rest of what they owned
      expect(await invitedRow(pat.user.id)).toBeNull();
      expect((await signupWith('del-link@wd.test', token)).status).toBe(400);
      expect(await db('AuditLog').countDocuments({ orgId: oid(orgId), action: 'invite.withdrawn' })).toBe(1);
    });
  });

  describe('forced order: the demotion is in flight when the invited person acts', () => {
    it('signing up with the link is refused, and no account is made', async () => {
      expect((await invite('forced-signup@wd.test', 'org_admin')).status).toBe(201);
      const token = await linkToken('forced-signup@wd.test');
      const gate = hold('setRole');
      const demotion = demote();
      await gate.reached;
      const signup = signupWith('forced-signup@wd.test', token);
      await wait(400); // the sign-up is running while the demotion is open
      gate.release();
      const [d, s] = await Promise.all([demotion, signup]);
      expect(d.status).toBe(200);
      expect(s.status).toBe(400);
      expect(await db('User').findOne({ email: 'forced-signup@wd.test' })).toBeNull();
      expect(await db('Membership').countDocuments({ orgId: oid(orgId), role: 'org_admin', status: 'active' })).toBe(1);
    });

    it('accepting an invited membership is refused (404) and the person is not a member', async () => {
      const pat = await verifiedPerson('Pat');
      expect((await invite(pat.user.email, 'org_admin')).status).toBe(201);
      const row = await invitedRow(pat.user.id);
      const session = await login(harness, pat);
      const gate = hold('setRole');
      const demotion = demote();
      await gate.reached;
      const accept = session.request('POST', `/invites/${row._id}/accept`);
      await wait(400);
      gate.release();
      const [d, a] = await Promise.all([demotion, accept]);
      expect(d.status).toBe(200);
      expect(a.status).toBe(404);
      expect(await db('Membership').findOne({ userId: oid(pat.user.id), orgId: oid(orgId) })).toBeNull();
    });

    it('handing an invitation over to a verified address creates nothing and audits nothing', async () => {
      const email = 'handover@wd.test';
      expect((await invite(email, 'org_admin')).status).toBe(201); // no account yet: a signup link
      const pat = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Hand Over', email });
      await db('User').updateOne({ _id: oid(pat.user.id) }, { $set: { emailVerifiedAt: new Date() } });
      const gate = hold('setRole');
      const demotion = demote();
      await gate.reached;
      const handOver = orgInviteService.handOverPending({ _id: pat.user.id, email });
      await wait(400);
      gate.release();
      const [d] = await Promise.all([demotion, handOver]);
      expect(d.status).toBe(200);
      expect(await db('Membership').findOne({ userId: oid(pat.user.id), orgId: oid(orgId) })).toBeNull();
      expect(await db('AuditLog').countDocuments({ action: 'invite.handed_over' })).toBe(0);
      expect((await db('OrgInvite').findOne({ email })).status).toBe('cancelled');
    });

    it('removal in flight: the same refusal for a signup link', async () => {
      expect((await invite('forced-removal@wd.test', 'org_admin')).status).toBe(201);
      const token = await linkToken('forced-removal@wd.test');
      const gate = hold('deleteById');
      const removal = removeBo();
      await gate.reached;
      const signup = signupWith('forced-removal@wd.test', token);
      await wait(400);
      gate.release();
      const [r, s] = await Promise.all([removal, signup]);
      expect(r.status).toBeLessThan(300);
      expect(s.status).toBe(400);
    });
  });

  describe('an administrator invites their own second address as an administrator, is demoted, and then uses it', () => {
    it('the signup link is refused', async () => {
      const second = 'bo.second@wd.test';
      expect((await invite(second, 'org_admin')).status).toBe(201);
      const token = await linkToken(second);
      expect((await demote()).status).toBe(200);
      const res = await signupWith(second, token);
      expect(res.status).toBe(400);
      expect(await db('User').findOne({ email: second })).toBeNull();
    });

    it('an invited membership for their second account cannot be accepted', async () => {
      const second = await verifiedPerson('Bo Second');
      expect((await invite(second.user.email, 'org_admin')).status).toBe(201);
      const row = await invitedRow(second.user.id);
      expect((await demote()).status).toBe(200);
      const session = await login(harness, second);
      expect((await session.request('POST', `/invites/${row._id}/accept`)).status).toBe(404);
      expect(await db('Membership').findOne({ userId: oid(second.user.id), orgId: oid(orgId) })).toBeNull();
    });
  });

  describe('no forcing: the invited person acts at the same moment as the demotion', () => {
    it('10 rounds: they either got in before the demotion, or are refused; nothing pending from the demoted person is left', async () => {
      for (let round = 0; round < 10; round += 1) {
        const pat = await verifiedPerson(`Race${round}`);
        const email = `race-${round}@wd.test`;
        const boRound = await createUser(harness.mongoose, { password: PASSWORD, name: `Bo Round ${round}` });
        const boRoundMembership = await createMembership(harness.mongoose, { orgId, userId: boRound.id, role: 'org_admin' });
        const boSession = await login(harness, { user: boRound, organization: { id: orgId } });
        expect((await inviteBy(boSession, pat.user.email, 'org_admin')).status).toBe(201);
        expect((await inviteBy(boSession, email, 'org_admin')).status).toBe(201);
        const token = await linkToken(email);
        const row = await invitedRow(pat.user.id);
        const session = await login(harness, pat);
        const [d, a, s] = await Promise.all([
          ada.request('PATCH', `/organizations/members/${boRoundMembership.id}`, { body: { role: 'recruiter' } }),
          session.request('POST', `/invites/${row._id}/accept`),
          signupWith(email, token),
        ]);
        expect(d.status).toBe(200);
        expect([200, 404]).toContain(a.status);
        expect([201, 400]).toContain(s.status);
        const member = await db('Membership').findOne({ userId: oid(pat.user.id), orgId: oid(orgId) });
        expect(Boolean(member)).toBe(a.status === 200);
        expect(member ? member.status : "active").toBe("active"); // never left half-accepted
        expect(Boolean(await db('User').findOne({ email }))).toBe(s.status === 201);
        expect(await db('OrgInvite').countDocuments({ invitedBy: oid(boRound.id), status: 'pending' })).toBe(0);
        expect(await db('Membership').countDocuments({ invitedBy: oid(boRound.id), status: 'invited' })).toBe(0);
      }
    });
  });
});
