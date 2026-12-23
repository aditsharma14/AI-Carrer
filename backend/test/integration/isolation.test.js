import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, seedTenantData } = require('./support/factories');

// Tenant-isolation matrix (M1.1, TEN-01; audit TEST-01 acceptance criterion).
//
// For every tenant-scoped endpoint group that exists today: a user in tenant
// B cannot read or change tenant A's data. Both users are org_admin of their
// own organization, so RBAC allows every call and ONLY tenancy can stop it.
// Each refusal is paired with a positive control (tenant A doing the same
// thing successfully), so a 404 means "isolated", not "route broken".
//
// Data is seeded once (beforeAll) and never reset between tests: logins are
// rate limited (20 per 15 minutes per process), so the file logs in exactly
// twice. Every write attempt below is followed by a native-driver read that
// proves nothing changed, so an isolation failure cannot hide behind a
// later test's data.
//
// Not covered here, on purpose: GET /jobs/:jobId/match, GET /jobs/matches and
// POST /jobs/:jobId/apply are cross-tenant by design for OPEN jobs (see
// job.repository.js); the seeded job is a draft, so they cannot reach it.

const PASSWORD = 'correct-horse-battery';
const MARKER = 'TENANT-A-PRIVATE';

describe('tenant isolation matrix: tenant B cannot read or change tenant A', () => {
  let harness;
  let db; // native collections, for proving nothing changed
  let a;
  let b;
  let data;
  let tokenA;
  let tokenB;

  const asA = (method, path, opts = {}) => harness.request(method, path, { token: tokenA, ...opts });
  const asB = (method, path, opts = {}) => harness.request(method, path, { token: tokenB, ...opts });
  const leaks = (res) => JSON.stringify(res.body ?? '').includes(MARKER);

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    db = (name) => m.model(name).collection;

    a = await createUserWithOrg(m, { password: PASSWORD, name: 'Tenant A Admin' });
    b = await createUserWithOrg(m, { password: PASSWORD, name: 'Tenant B Admin' });
    const candidate = await createUserWithOrg(m, { role: 'seeker', name: 'Candidate C' });
    data = await seedTenantData(m, { orgId: a.organization.id, userId: a.user.id, candidate, marker: MARKER });

    const login = async (user) => {
      const res = await harness.request('POST', '/auth/login', { body: { email: user.email, password: PASSWORD } });
      expect(res.status).toBe(200);
      return res.body.accessToken;
    };
    tokenA = await login(a.user);
    tokenB = await login(b.user);
  });
  afterAll(async () => {
    await harness.stop();
  });

  describe('control: tenant A can use its own data through the same endpoints', () => {
    it('reads its resume with the current version joined (TEN-02 end to end)', async () => {
      const res = await asA('GET', `/resumes/${data.resume._id}`);
      expect(res.status).toBe(200);
      expect(res.body.structuredData.summary).toBe(`${MARKER} resume summary`);
    });

    it('reads its job, AI job, mock interview, coaching sessions and ranked candidates', async () => {
      expect((await asA('GET', `/jobs/${data.job._id}`)).status).toBe(200);
      expect((await asA('GET', `/ai-jobs/${data.aiJob._id}`)).body.status).toBe('done');
      expect((await asA('GET', `/interviews/mock-sessions/${data.mockSession._id}`)).status).toBe(200);
      expect(await asA('GET', '/coaching/sessions').then((r) => r.body)).toHaveLength(1);

      const candidates = await asA('GET', `/jobs/${data.job._id}/candidates`);
      expect(candidates.status).toBe(200);
      expect(candidates.body.items).toHaveLength(1);
    });
  });

  describe('organizations', () => {
    it('naming tenant A in X-Org-Id is refused on every tenant-scoped route', async () => {
      const paths = [
        '/organizations/settings',
        '/organizations/members',
        '/resumes',
        '/resumes/latest-ats-score',
        `/resumes/${data.resume._id}`,
        '/coaching/sessions',
        '/coaching/skill-gap/latest',
        '/jobs',
        `/jobs/${data.job._id}`,
        `/jobs/${data.job._id}/candidates`,
        '/interviews/mock-sessions',
        `/interviews/mock-sessions/${data.mockSession._id}`,
        '/learning/recommendations/latest',
        '/analytics/overview',
        `/ai-jobs/${data.aiJob._id}`,
      ];
      for (const path of paths) {
        const res = await asB('GET', path, { orgId: a.organization.id });
        expect({ path, status: res.status }).toEqual({ path, status: 403 });
      }
    });

    it('cannot change tenant A\'s settings by naming it', async () => {
      const res = await asB('PATCH', '/organizations/settings', { orgId: a.organization.id, body: { name: 'hijacked' } });
      expect(res.status).toBe(403);
      expect((await db('Organization').findOne({ _id: a.organization.id })).name).toBe(a.organization.name);
    });

    it('lists only its own members', async () => {
      const res = await asB('GET', '/organizations/members');
      expect(res.status).toBe(200);
      expect(res.body.map((m) => m.email)).toEqual([b.user.email]);
    });

    it('cannot remove tenant A\'s membership by id', async () => {
      const res = await asB('DELETE', `/organizations/members/${a.membership.id}`);
      // Today this is a silent no-op (204): the delete is scoped to B's org and
      // matches nothing. The guarantee under test is that A's membership survives.
      expect(res.status).toBe(204);
      expect(await db('Membership').findOne({ _id: a.membership.id })).toBeTruthy();
    });
  });

  describe('resumes', () => {
    it('cannot read tenant A\'s resume, and it is not in its own list', async () => {
      expect((await asB('GET', `/resumes/${data.resume._id}`)).status).toBe(404);
      const list = await asB('GET', '/resumes');
      expect(list.status).toBe(200);
      expect(list.body.items).toEqual([]);
    });

    it('cannot run a review or ATS score on tenant A\'s resume', async () => {
      const review = await asB('POST', `/resumes/${data.resume._id}/review`);
      expect(review.status).toBe(404);
      expect(leaks(review)).toBe(false);

      const ats = await asB('POST', `/resumes/${data.resume._id}/ats-score`, { body: {} });
      expect(ats.status).toBe(404);
      expect(await db('AiJob').countDocuments({ orgId: b.organization.id })).toBe(0); // nothing was queued
    });
  });

  describe('jobs and matching', () => {
    it('cannot read tenant A\'s job, and it is not in its own list', async () => {
      expect((await asB('GET', `/jobs/${data.job._id}`)).status).toBe(404);
      const list = await asB('GET', '/jobs');
      expect(list.status).toBe(200);
      expect(list.body.items).toEqual([]);
    });

    it('cannot edit tenant A\'s job', async () => {
      const res = await asB('PATCH', `/jobs/${data.job._id}`, { body: { title: 'hijacked by B' } });
      expect(res.status).toBe(404);
      expect((await db('Job').findOne({ _id: data.job._id })).title).toBe(`${MARKER} job`);
    });

    it('cannot trigger matching on tenant A\'s job', async () => {
      expect((await asB('POST', `/jobs/${data.job._id}/match`)).status).toBe(404);
      expect(await db('AiJob').countDocuments({ orgId: b.organization.id })).toBe(0);
    });

    it('answers the same for tenant A\'s job as for a job that exists nowhere (404 for both)', async () => {
      // Round 2 audit m9: a 200 with an empty list for another org's job told B that the id
      // exists somewhere. Both answers must now be identical, and no candidate of A is returned.
      const other = await asB('GET', `/jobs/${data.job._id}/candidates`);
      const nowhere = await asB('GET', '/jobs/64b000000000000000000001/candidates');
      expect(nowhere.status).toBe(404);
      expect(other.status).toBe(404);
      const { requestId: _a, ...otherBody } = other.body; // the request id differs per call, by design
      const { requestId: _b, ...nowhereBody } = nowhere.body;
      expect(otherBody).toEqual(nowhereBody);
      expect(leaks(other)).toBe(false);
    });

    it('cannot view or summarise tenant A\'s candidate', async () => {
      const candidateId = data.application.candidateUserId;
      expect((await asB('GET', `/candidates/${candidateId}?jobId=${data.job._id}`)).status).toBe(404);
      expect((await asB('POST', `/jobs/${data.job._id}/candidates/${candidateId}/summary`)).status).toBe(404);
    });
  });

  describe('coaching', () => {
    it('cannot post into tenant A\'s coaching session, and does not see it', async () => {
      const res = await asB('POST', `/coaching/sessions/${data.coachingSession._id}/messages`, { body: { message: 'hello' } });
      expect(res.status).toBe(404);
      expect((await db('CoachingSession').findOne({ _id: data.coachingSession._id })).messages).toHaveLength(1);

      const list = await asB('GET', '/coaching/sessions');
      expect(list.status).toBe(200);
      expect(list.body).toEqual([]);
    });
  });

  describe('interviews', () => {
    it('cannot read or answer tenant A\'s mock interview, and does not see it', async () => {
      expect((await asB('GET', `/interviews/mock-sessions/${data.mockSession._id}`)).status).toBe(404);

      const respond = await asB('POST', `/interviews/mock-sessions/${data.mockSession._id}/respond`, { body: { answer: 'mine now' } });
      expect(respond.status).toBe(404);
      expect((await db('MockInterviewSession').findOne({ _id: data.mockSession._id })).transcript).toHaveLength(1);

      const list = await asB('GET', '/interviews/mock-sessions');
      expect(list.status).toBe(200);
      expect(list.body.items).toEqual([]);
    });

    it('cannot start a mock interview from tenant A\'s question set', async () => {
      const res = await asB('POST', '/interviews/mock-sessions', { body: { interviewSetId: String(data.interviewSet._id) } });
      expect(res.status).toBe(404);
      expect(await db('MockInterviewSession').countDocuments({ orgId: b.organization.id })).toBe(0);
    });
  });

  describe('AI jobs', () => {
    it('cannot read tenant A\'s AI job result', async () => {
      const res = await asB('GET', `/ai-jobs/${data.aiJob._id}`);
      expect(res.status).toBe(404);
      expect(leaks(res)).toBe(false);
    });
  });
});
