import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// MY APPLICATIONS (ADR 0038). A seeker sees their own applications with status and history, and can withdraw. "withdrawn" is a final
// status that only the candidate can set; it takes the application out of ranking, search and the recruiter's funnel, and the candidate
// may apply again to the same job while it is open.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'Build and run backend services with node.js and mongodb for our hiring product.';

describe('my applications and withdrawing (TD: a seeker could not see or withdraw an application)', () => {
  let harness;
  let ObjectId;
  let recruiter; // org_admin of org A
  let outsider; // org_admin of another organization
  let seekerOne;
  let seekerTwo;
  let orgA;
  let job;
  let applicationOne;
  const db = (name) => harness.mongoose.model(name).collection;

  const seeker = async (name) => {
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name });
    await insertRaw(harness.mongoose, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    return { ...(await login(harness, seed)), seed };
  };
  const mine = (session, query = '') => session.request('GET', `/applications${query}`);
  const withdraw = (session, id) => session.request('POST', `/applications/${id}/withdraw`);
  const jobFromApi = async (id) => (await recruiter.request('GET', `/jobs/${id}`)).body;
  const setStatus = (id, status, session = recruiter) => session.request('PATCH', `/jobs/${job.id}/applications/${id}/status`, { body: { status } });

  beforeAll(async () => {
    harness = await startHarness();
    ObjectId = harness.mongoose.Types.ObjectId;
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    const adminSeed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgA = adminSeed.organization;
    recruiter = await login(harness, adminSeed);
    outsider = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Other Admin' }));
    seekerOne = await seeker('Sam Seeker');
    seekerTwo = await seeker('Quinn Seeker');
    job = (await recruiter.request('POST', '/jobs', { body: { title: 'Backend engineer', location: 'Berlin', description: DESCRIPTION, status: 'open' } })).body;
    applicationOne = (await seekerOne.request('POST', `/jobs/${job.id}/apply`)).body;
  });

  describe('listing', () => {
    it('shows the person their own applications with the job, the status and the history, and nobody else’s', async () => {
      const res = await mine(seekerOne);
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({ id: applicationOne.id, jobId: job.id, jobTitle: 'Backend engineer', location: 'Berlin', jobStatus: 'open', status: 'applied', canWithdraw: true });
      expect(res.body.items[0].statusHistory).toEqual([{ from: null, to: 'applied', at: expect.any(String) }]);
      expect((await mine(seekerTwo)).body.items).toEqual([]);
      expect((await mine(outsider)).body.items).toEqual([]);
    });

    it("follows the recruiter's changes, and the history names no recruiter", async () => {
      expect((await setStatus(applicationOne.id, 'screening')).status).toBe(200);
      expect((await setStatus(applicationOne.id, 'interviewing')).status).toBe(200);
      const [item] = (await mine(seekerOne)).body.items;
      expect(item.status).toBe('interviewing');
      expect(item.statusHistory.map((h) => [h.from, h.to])).toEqual([[null, 'applied'], ['applied', 'screening'], ['screening', 'interviewing']]);
      expect(JSON.stringify(item)).not.toContain(recruiter.userId);
      expect(item.statusHistory.every((h) => !('by' in h))).toBe(true);
    });

    it('says when the job was closed, and that a final application cannot be withdrawn', async () => {
      await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { status: 'closed' } });
      for (const next of ['screening', 'interviewing', 'offered', 'hired']) await setStatus(applicationOne.id, next);
      const [item] = (await mine(seekerOne)).body.items;
      expect(item).toMatchObject({ jobStatus: 'closed', status: 'hired', canWithdraw: false });
    });

    it('pages newest first, twenty at a time', async () => {
      const base = Date.now() + 10_000; // newer than the real application, so it is the oldest of 21
      for (let i = 0; i < 20; i += 1) {
        await insertRaw(harness.mongoose, 'Application', { orgId: orgA.id, jobId: new ObjectId(), candidateUserId: new ObjectId(seekerOne.userId), candidateOrgId: seekerOne.seed.organization.id, resumeId: new ObjectId(), status: 'applied', statusHistory: [{ from: null, to: 'applied', by: new ObjectId(seekerOne.userId), at: new Date() }], createdAt: new Date(base + i * 1000), updatedAt: new Date(base + i * 1000) });
      }
      const first = await mine(seekerOne);
      expect(first.body.items).toHaveLength(20);
      expect(first.body.items.at(-1).id).not.toBe(applicationOne.id); // the real one is the oldest of 21
      expect(first.body.nextCursor).toBeTruthy();
      const next = await mine(seekerOne, `?cursor=${first.body.nextCursor}`);
      expect(next.body.items.map((i) => i.id)).toEqual([applicationOne.id]);
      expect(next.body.nextCursor).toBeNull();
    });
  });

  describe('withdrawing', () => {
    it('makes the application withdrawn, adds to its history, and takes the person out of the count, ranking and the recruiter’s view', async () => {
      await insertRaw(harness.mongoose, 'MatchResult', { orgId: orgA.id, jobId: new ObjectId(job.id), applicationId: new ObjectId(applicationOne.id), candidateUserId: new ObjectId(seekerOne.userId), score: 80, matchedSkills: ['node.js'], gapSkills: [], rank: 1 });
      expect((await jobFromApi(job.id)).applicantCount).toBe(1);
      expect((await recruiter.request('GET', `/jobs/${job.id}/candidates`)).body.items).toHaveLength(1);

      const res = await withdraw(seekerOne, applicationOne.id);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id: applicationOne.id, status: 'withdrawn' });
      expect(res.body.statusHistory.map((h) => [h.from, h.to])).toEqual([[null, 'applied'], ['applied', 'withdrawn']]);

      expect((await jobFromApi(job.id)).applicantCount).toBe(0);
      expect((await recruiter.request('GET', `/jobs/${job.id}/candidates`)).body.items).toEqual([]);
      expect((await recruiter.request('GET', `/candidates/${seekerOne.userId}?jobId=${job.id}`)).status).toBe(404);
      expect(await db('MatchResult').countDocuments({ applicationId: new ObjectId(applicationOne.id) })).toBe(0);
      const [item] = (await mine(seekerOne)).body.items;
      expect(item).toMatchObject({ status: 'withdrawn', canWithdraw: false });
      expect(await db('AuditLog').countDocuments({ action: 'application.withdrawn' })).toBe(1);
    });

    it('the recruiter cannot move a withdrawn application, nor set withdrawn on one', async () => {
      const other = (await seekerTwo.request('POST', `/jobs/${job.id}/apply`)).body;
      await withdraw(seekerOne, applicationOne.id);
      const moved = await setStatus(applicationOne.id, 'screening');
      expect(moved.status).toBe(409);
      expect(moved.body.message).toMatch(/final/);
      expect((await setStatus(other.id, 'withdrawn')).status).toBe(400); // only the candidate withdraws
    });

    it("cannot be done for someone else's application, by a recruiter, or by another organization", async () => {
      expect((await withdraw(seekerTwo, applicationOne.id)).status).toBe(404);
      expect((await withdraw(recruiter, applicationOne.id)).status).toBe(404);
      expect((await withdraw(outsider, applicationOne.id)).status).toBe(404);
      expect((await mine(seekerOne)).body.items[0].status).toBe('applied');
    });

    it('is allowed from every stage that is not final, and refused from hired, rejected and withdrawn', async () => {
      for (const path of [['screening'], ['screening', 'interviewing'], ['screening', 'interviewing', 'offered']]) {
        const person = await seeker(`Person ${path.length}`);
        const app = (await person.request('POST', `/jobs/${job.id}/apply`)).body;
        for (const next of path) await setStatus(app.id, next);
        expect((await withdraw(person, app.id)).status).toBe(200);
      }
      for (const [terminal, path] of [['hired', ['screening', 'interviewing', 'offered', 'hired']], ['rejected', ['rejected']]]) {
        const person = await seeker(`Final ${terminal}`);
        const app = (await person.request('POST', `/jobs/${job.id}/apply`)).body;
        for (const next of path) await setStatus(app.id, next);
        const refused = await withdraw(person, app.id);
        expect(refused.status, terminal).toBe(409);
        expect(refused.body.code).toBe('CONFLICT');
      }
      expect((await withdraw(seekerOne, applicationOne.id)).status).toBe(200);
      expect((await withdraw(seekerOne, applicationOne.id)).status).toBe(409);
    });

    it('two withdrawals at once record one withdrawal and take the count down once', async () => {
      const results = await Promise.all([withdraw(seekerOne, applicationOne.id), withdraw(seekerOne, applicationOne.id)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      expect((await jobFromApi(job.id)).applicantCount).toBe(0);
      const application = await db('Application').findOne({ _id: new ObjectId(applicationOne.id) });
      expect(application.statusHistory.filter((h) => h.to === 'withdrawn')).toHaveLength(1);
    });

    it('a withdrawal and a recruiter move at once end in one consistent state', async () => {
      const [w, m] = await Promise.all([withdraw(seekerOne, applicationOne.id), setStatus(applicationOne.id, 'screening')]);
      const application = await db('Application').findOne({ _id: new ObjectId(applicationOne.id) });
      expect([w.status, m.status].every((s) => [200, 409].includes(s))).toBe(true);
      expect(['withdrawn', 'screening']).toContain(application.status);
      // whichever came last by the compare-and-set, history and status agree
      expect(application.statusHistory.at(-1).to).toBe(application.status);
    });
  });

  describe('applying again', () => {
    it('after a withdrawal the same application is reopened as applied, with the history and the count to show it', async () => {
      await withdraw(seekerOne, applicationOne.id);
      const again = await seekerOne.request('POST', `/jobs/${job.id}/apply`);
      expect(again.status).toBe(201);
      expect(again.body).toMatchObject({ id: applicationOne.id, status: 'applied' });
      expect((await jobFromApi(job.id)).applicantCount).toBe(1);
      const [item] = (await mine(seekerOne)).body.items;
      expect(item.statusHistory.map((h) => [h.from, h.to])).toEqual([[null, 'applied'], ['applied', 'withdrawn'], ['withdrawn', 'applied']]);
      expect(await db('Application').countDocuments({ jobId: new ObjectId(job.id), candidateUserId: new ObjectId(seekerOne.userId) })).toBe(1);
      expect((await recruiter.request('GET', `/jobs/${job.id}`)).body.applicantCount).toBe(1);
    });

    it('is refused while the application is live, and after a final decision', async () => {
      expect((await seekerOne.request('POST', `/jobs/${job.id}/apply`)).status).toBe(409);
      await setStatus(applicationOne.id, 'rejected');
      expect((await seekerOne.request('POST', `/jobs/${job.id}/apply`)).status).toBe(409);
    });

    it('is refused when the job is closed', async () => {
      await withdraw(seekerOne, applicationOne.id);
      await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { status: 'closed' } });
      expect((await seekerOne.request('POST', `/jobs/${job.id}/apply`)).status).toBe(404);
      expect((await mine(seekerOne)).body.items[0].status).toBe('withdrawn');
    });

    it('two applications again at once reopen it once', async () => {
      await withdraw(seekerOne, applicationOne.id);
      const results = await Promise.all([seekerOne.request('POST', `/jobs/${job.id}/apply`), seekerOne.request('POST', `/jobs/${job.id}/apply`)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect((await jobFromApi(job.id)).applicantCount).toBe(1);
    });
  });

  describe('analytics', () => {
    it('a withdrawn application is not an active candidate', async () => {
      const second = (await seekerTwo.request('POST', `/jobs/${job.id}/apply`)).body;
      expect(second.status).toBe('applied');
      await withdraw(seekerOne, applicationOne.id);
      await db('OrgStats').deleteMany({});
      const stats = await recruiter.request('GET', '/analytics/overview');
      expect(stats.status).toBe(200);
      expect(stats.body.activeCandidates).toBe(1);
    });
  });
});
