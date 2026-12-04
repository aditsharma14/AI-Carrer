import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createOrganization, createMembership, insertRaw } = require('./support/factories');
const { tokenFor } = require('./support/session');
const { PERMISSIONS, capabilityMatches } = require('../../src/middleware/rbac.middleware');

// RBAC-01 and AUTH-04 against a real database: AI-job scope, every role against every
// route that declares a capability or role (table-driven from the REAL route table), and
// which organization a request is for.
const ROLES = ['org_admin', 'hiring_manager', 'recruiter', 'interviewer', 'seeker'];
const OID = '64b7f0c2a1b2c3d4e5f60718'; // a well-formed id that matches nothing

function routeTable() {
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) });
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(require('../../src/routes').stack);
  return found;
}

describe('authorization against a real database', () => {
  let harness;
  let ObjectId;
  let db;
  let orgA;
  let orgB;
  const people = {}; // role -> { id, token }
  let adminB;

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    db = (name) => m.model(name).collection;
    orgA = await createOrganization(m, { name: 'Org A' });
    orgB = await createOrganization(m, { name: 'Org B' });
    for (const role of ROLES) {
      const user = await createUser(m, { name: role });
      await createMembership(m, { orgId: orgA.id, userId: user.id, role });
      people[role] = { id: user.id, token: await tokenFor(harness, user.id) };
    }
    const second = await createUser(m, { name: 'second recruiter' });
    await createMembership(m, { orgId: orgA.id, userId: second.id, role: 'recruiter' });
    people.recruiter2 = { id: second.id, token: await tokenFor(harness, second.id) };
    const b = await createUser(m, { name: 'admin of B' });
    await createMembership(m, { orgId: orgB.id, userId: b.id, role: 'org_admin' });
    adminB = { id: b.id, token: await tokenFor(harness, b.id) };
  });
  afterAll(async () => {
    await harness.stop();
  });

  const call = (who, method, path, opts = {}) => harness.request(method, path, { token: who.token, orgId: who === adminB ? orgB.id : orgA.id, ...opts });

  describe("GET /ai-jobs/:jobId is scoped to its creator and org_admins", () => {
    let job;
    beforeAll(async () => {
      job = await insertRaw(harness.mongoose, 'AiJob', {
        orgId: orgA.id,
        type: 'resume-parse',
        status: 'done',
        createdBy: people.recruiter.id,
        payload: {},
        result: { structuredData: { summary: 'private parsed resume data' } },
        attempts: 1,
      });
    });

    it('the member who started it can read it', async () => {
      const res = await call(people.recruiter, 'GET', `/ai-jobs/${job._id}`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('done');
      expect(res.body.result.structuredData.summary).toBe('private parsed resume data');
    });

    it('an org_admin can read it', async () => {
      expect((await call(people.org_admin, 'GET', `/ai-jobs/${job._id}`)).status).toBe(200);
    });

    it.each(['recruiter2', 'hiring_manager', 'interviewer', 'seeker'])('another member of the same organization (%s) gets 404, and no data', async (who) => {
      const res = await call(people[who], 'GET', `/ai-jobs/${job._id}`);
      expect(res.status).toBe(404);
      expect(res.text).not.toContain('private parsed resume data');
    });

    it('the 404 is the same body as for a job that does not exist, so its existence is not revealed', async () => {
      const real = await call(people.interviewer, 'GET', `/ai-jobs/${job._id}`);
      const missing = await call(people.interviewer, 'GET', `/ai-jobs/${OID}`);
      expect(real.status).toBe(missing.status);
      expect(real.body.message).toBe(missing.body.message);
    });

    it("another tenant's admin gets 404", async () => {
      expect((await call(adminB, 'GET', `/ai-jobs/${job._id}`)).status).toBe(404);
    });
  });

  describe('each role against every route that declares a capability or a role', () => {
    const guarded = routeTable()
      .map((r) => ({ ...r, policy: r.handlers.map((h) => h.policy).find((p) => p && (p.type === 'permission' || p.type === 'role')) }))
      .filter((r) => r.policy);

    const allowed = (role, policy) => (policy.type === 'role' ? policy.roles.includes(role) : (PERMISSIONS[role] || []).some((g) => capabilityMatches(g, policy.capability)));

    it('finds the guarded routes', () => {
      expect(guarded.length).toBeGreaterThanOrEqual(20);
    });

    // A 403 means the policy refused; anything else means the request got past it
    // (it may still fail later, for example 400 on an empty body or 404 on an unknown id).
    for (const role of ROLES) {
      it(`${role}: refused exactly where its role or capabilities do not reach`, async () => {
        const wrong = [];
        for (const route of guarded) {
          const path = route.path.replace(/:[A-Za-z]+/g, OID);
          const res = await call(people[role], route.method, path, { body: route.method === 'GET' || route.method === 'DELETE' ? undefined : {} });
          const refused = res.status === 403;
          if (refused === allowed(role, route.policy)) wrong.push(`${route.method} ${route.path} -> ${res.status}, expected ${allowed(role, route.policy) ? 'allowed' : 'refused (403)'}`);
        }
        expect(wrong).toEqual([]);
      });
    }

    it('spot checks that do not use the matcher: who can and cannot change a candidate\'s status or post a job', async () => {
      const move = (who) => call(who, 'PATCH', `/jobs/${OID}/applications/${OID}/status`, { body: { status: 'screening' } });
      expect((await move(people.hiring_manager)).status).toBe(403); // holds candidate:view and candidate:rank, not candidate:*
      expect((await move(people.interviewer)).status).toBe(403);
      expect((await move(people.seeker)).status).toBe(403);
      expect((await move(people.recruiter)).status).toBe(404); // allowed; the application does not exist
      expect((await call(people.interviewer, 'POST', '/jobs', { body: {} })).status).toBe(403);
      expect((await call(people.seeker, 'GET', '/jobs')).status).toBe(403);
    });
  });

  describe('which organization a request is for (AUTH-04)', () => {
    let both;
    beforeAll(async () => {
      const user = await createUser(harness.mongoose, { name: 'in two orgs' });
      await createMembership(harness.mongoose, { orgId: orgA.id, userId: user.id, role: 'recruiter' });
      await createMembership(harness.mongoose, { orgId: orgB.id, userId: user.id, role: 'seeker' });
      both = { id: user.id, token: await tokenFor(harness, user.id) };
    });

    it('with several memberships and no X-Org-Id the request is refused (400), not guessed', async () => {
      const res = await harness.request('GET', '/organizations/settings', { token: both.token });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/X-Org-Id/);
    });

    it('the header picks the organization, and the role is that membership\'s role', async () => {
      const asA = await harness.request('GET', '/jobs', { token: both.token, orgId: orgA.id });
      const asB = await harness.request('GET', '/jobs', { token: both.token, orgId: orgB.id });
      expect(asA.status).toBe(200); // recruiter in A
      expect(asB.status).toBe(403); // seeker in B
    });

    it('with exactly one membership no header is needed', async () => {
      expect((await harness.request('GET', '/organizations/settings', { token: people.recruiter.token })).status).toBe(200);
    });

    it('listing memberships needs no organization at all', async () => {
      const res = await harness.request('GET', '/organizations/my-memberships', { token: both.token });
      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
    });
  });
});
