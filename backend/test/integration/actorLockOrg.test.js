import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createOrganization, createMembership } = require('./support/factories');
const { tokenFor } = require('./support/session');
const membershipRepository = require('../../src/modules/identity/membership.repository');

// THE ACTOR IS CHECKED UNDER THE SAME LOCK AS THE CHANGE. requirePermission looks at the caller's role before the transaction; an administrator
// being demoted or removed at that very moment passed it, and their request then ran after the demotion committed (ADR 0040, 0041). Every
// org:manage write now takes the organization lock, loads the ACTOR's membership inside the transaction, and refuses (403, nothing written)
// unless it is active and still holds org:manage.
//  - "forced" tests hold the first transaction open (after its write, before its commit) so the second request provably starts in between;
//  - the rounds with no forcing run the same race on a real MongoDB, as the bug was found.
const PASSWORD = 'correct-horse-battery';
const ROUNDS = 20;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('an administrator who is being demoted or removed cannot keep managing the organization', () => {
  let harness;
  let counter = 0;
  const oid = (hex) => harness.mongoose.Types.ObjectId.createFromHexString(String(hex));
  const db = (name) => harness.mongoose.model(name).collection;

  /** A fresh organization with the given roles; returns people by name with a request helper each. */
  async function org(roles) {
    const organization = await createOrganization(harness.mongoose);
    const people = {};
    for (const [name, role] of Object.entries(roles)) {
      counter += 1;
      const user = await createUser(harness.mongoose, { password: PASSWORD, name: `${name} ${counter}` });
      const membership = await createMembership(harness.mongoose, { orgId: organization.id, userId: user.id, role });
      const token = await tokenFor(harness, user.id);
      people[name] = {
        userId: String(user.id),
        membershipId: String(membership.id),
        email: user.email,
        request: (method, path, opts = {}) => harness.request(method, path, { token, orgId: organization.id, ...opts }),
      };
    }
    return { orgId: organization.id, ...people };
  }
  const roleOf = async (membershipId) => (await db('Membership').findOne({ _id: oid(membershipId) }))?.role;
  const exists = async (membershipId) => Boolean(await db('Membership').findOne({ _id: oid(membershipId) }));
  const setRole = (who, target, role) => who.request('PATCH', `/organizations/members/${target.membershipId}`, { body: { role } });
  const remove = (who, target) => who.request('DELETE', `/organizations/members/${target.membershipId}`);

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
  });
  afterAll(async () => {
    await harness.stop();
  });
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await harness.reset();
  });

  describe('changing a role', () => {
    it(`a demotion and five self-promotions at the same moment, ${ROUNDS} rounds: the demoted role always stands`, async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const o = await org({ ada: 'org_admin', bo: 'org_admin' });
        const results = await Promise.all([setRole(o.ada, o.bo, 'recruiter'), ...Array.from({ length: 5 }, () => setRole(o.bo, o.bo, 'org_admin'))]);
        expect(results[0].status, `round ${round}: the demotion`).toBe(200);
        expect(await roleOf(o.bo.membershipId), `round ${round}: final role`).toBe('recruiter');
        for (const r of results.slice(1)) expect([200, 403]).toContain(r.status);
      }
    });

    it('forced order: a self-promotion that started before the demotion committed is refused, and the role stays demoted', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin' });
      const gate = hold('setRole');
      const demotion = setRole(o.ada, o.bo, 'recruiter');
      await gate.reached; // the demotion is written and not yet committed: Bo still holds org:manage as far as anybody can read
      const promotion = setRole(o.bo, o.bo, 'org_admin');
      await wait(400); // it has passed the permission check and is waiting on the organization lock
      gate.release();
      expect((await demotion).status).toBe(200);
      const answered = await promotion;
      expect(answered.status).toBe(403);
      expect(await roleOf(o.bo.membershipId)).toBe('recruiter');
      expect(await db('AuditLog').countDocuments({ action: 'member.role_changed', actorUserId: oid(o.bo.userId) })).toBe(0);
    });

    it('an administrator may still demote themselves while another active administrator exists', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin' });
      expect((await setRole(o.bo, o.bo, 'recruiter')).status).toBe(200);
      expect(await roleOf(o.bo.membershipId)).toBe('recruiter');
      expect((await setRole(o.ada, o.ada, 'recruiter')).status).toBe(409); // now the only one: LAST_ADMIN
    });
  });

  describe('removing a member', () => {
    it('forced order: an administrator being removed cannot promote someone else once the removal commits', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin', cy: 'recruiter' });
      const gate = hold('deleteById');
      const removal = remove(o.ada, o.bo);
      await gate.reached;
      const promotion = setRole(o.bo, o.cy, 'org_admin');
      await wait(400);
      gate.release();
      expect((await removal).status).toBeLessThan(300);
      expect((await promotion).status).toBe(403);
      expect(await roleOf(o.cy.membershipId)).toBe('recruiter');
      expect(await db('AuditLog').countDocuments({ action: 'member.role_changed' })).toBe(0);
    });

    it(`a removal and a promotion by the removed administrator at the same moment, ${ROUNDS} rounds: the answer always matches what is stored`, async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const o = await org({ ada: 'org_admin', bo: 'org_admin', cy: 'recruiter' });
        const [removal, promotion] = await Promise.all([remove(o.ada, o.bo), setRole(o.bo, o.cy, 'org_admin')]);
        expect(removal.status, `round ${round}`).toBeLessThan(300);
        expect(await exists(o.bo.membershipId)).toBe(false);
        // 200: it committed before the removal; 403: it was refused and wrote nothing. Never a success that is not in the database.
        expect([200, 403], `round ${round}`).toContain(promotion.status);
        expect(await roleOf(o.cy.membershipId), `round ${round}`).toBe(promotion.status === 200 ? 'org_admin' : 'recruiter');
      }
    });

    it(`two administrators removing each other at the same moment, ${ROUNDS} rounds: exactly one remains and the other is refused with 403`, async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const o = await org({ ada: 'org_admin', bo: 'org_admin' });
        const [a, b] = await Promise.all([remove(o.ada, o.bo), remove(o.bo, o.ada)]);
        const remaining = [(await exists(o.ada.membershipId)) && 'ada', (await exists(o.bo.membershipId)) && 'bo'].filter(Boolean);
        expect(remaining, `round ${round}`).toHaveLength(1);
        const winner = remaining[0] === 'ada' ? a : b;
        const loser = remaining[0] === 'ada' ? b : a;
        expect(winner.status, `round ${round}: winner`).toBeLessThan(300);
        expect(loser.status, `round ${round}: loser`).toBe(403);
      }
    });

    it('an administrator may still remove themselves while another active administrator exists', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin' });
      expect((await remove(o.bo, o.bo)).status).toBeLessThan(300);
      expect(await exists(o.bo.membershipId)).toBe(false);
    });
  });

  describe('the other org:manage writes take the same lock and check', () => {
    const NEW_ADMIN = 'newhire@actor.test';
    const invite = (who, email, role = 'org_admin') => who.request('POST', '/organizations/invites', { body: { email, role } });

    it('forced order, an address with no account: a demoted administrator cannot invite a new administrator', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin' });
      const gate = hold('setRole');
      const demotion = setRole(o.ada, o.bo, 'recruiter');
      await gate.reached;
      const attempt = invite(o.bo, NEW_ADMIN);
      await wait(400);
      gate.release();
      expect((await demotion).status).toBe(200);
      expect((await attempt).status).toBe(403);
      expect(await db('OrgInvite').countDocuments({ email: NEW_ADMIN })).toBe(0);
    });

    it('forced order, an address with an account: the invited membership is not created either', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin' });
      const target = await createUser(harness.mongoose, { password: PASSWORD, name: 'Has Account' });
      const gate = hold('setRole');
      const demotion = setRole(o.ada, o.bo, 'recruiter');
      await gate.reached;
      const attempt = invite(o.bo, target.email);
      await wait(400);
      gate.release();
      await demotion;
      expect((await attempt).status).toBe(403);
      expect(await db('Membership').countDocuments({ userId: target.id })).toBe(0);
    });

    it(`an invitation and a demotion at the same moment, ${ROUNDS} rounds: the answer always matches what is stored`, async () => {
      for (let round = 0; round < ROUNDS; round += 1) {
        const o = await org({ ada: 'org_admin', bo: 'org_admin' });
        const email = `round${round}@actor.test`;
        const [demotion, attempt] = await Promise.all([setRole(o.ada, o.bo, 'recruiter'), invite(o.bo, email)]);
        expect(demotion.status).toBe(200);
        expect([201, 403], `round ${round}`).toContain(attempt.status);
        expect(await db('OrgInvite').countDocuments({ email }), `round ${round}`).toBe(attempt.status === 201 ? 1 : 0);
      }
    });

    it('forced order: a demoted administrator cannot cancel an invitation', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin' });
      expect((await invite(o.ada, NEW_ADMIN, 'recruiter')).status).toBe(201);
      const row = await db('OrgInvite').findOne({ email: NEW_ADMIN });
      const gate = hold('setRole');
      const demotion = setRole(o.ada, o.bo, 'recruiter');
      await gate.reached;
      const attempt = o.bo.request('DELETE', `/organizations/invites/${row._id}`);
      await wait(400);
      gate.release();
      await demotion;
      expect((await attempt).status).toBe(403);
      expect((await db('OrgInvite').findOne({ _id: row._id })).status).toBe('pending');
    });

    it('forced order: a demoted administrator cannot change the organization settings', async () => {
      const o = await org({ ada: 'org_admin', bo: 'org_admin' });
      const before = (await db('Organization').findOne({ _id: oid(o.orgId) })).name;
      const gate = hold('setRole');
      const demotion = setRole(o.ada, o.bo, 'recruiter');
      await gate.reached;
      const attempt = o.bo.request('PATCH', '/organizations/settings', { body: { name: 'Hijacked' } });
      await wait(400);
      gate.release();
      await demotion;
      expect((await attempt).status).toBe(403);
      expect((await db('Organization').findOne({ _id: oid(o.orgId) })).name).toBe(before);
    });

    it('an administrator who is still active invites, cancels and renames as before', async () => {
      const o = await org({ ada: 'org_admin' });
      expect((await invite(o.ada, NEW_ADMIN, 'recruiter')).status).toBe(201);
      const row = await db('OrgInvite').findOne({ email: NEW_ADMIN });
      expect((await o.ada.request('DELETE', `/organizations/invites/${row._id}`)).status).toBe(204);
      expect((await o.ada.request('PATCH', '/organizations/settings', { body: { name: 'Renamed' } })).status).toBe(200);
    });
  });
});
