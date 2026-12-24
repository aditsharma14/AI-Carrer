import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// TD-46. A recruiter publishes, closes and reopens a job, and edits it, through the API the screens call.
// Rules under test (ADR 0036): draft -> open -> closed -> open; nothing goes back to draft; closing stops new applications and
// keeps the ones already made, which the recruiter can still move through the pipeline.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'Build and run backend services with node.js and mongodb for our hiring product.';

describe('job publishing: draft, open, closed, reopen (TD-46)', () => {
  let harness;
  let recruiter;
  let admin;
  let otherAdmin;
  let seekerOne;
  let seekerTwo;
  let auditCollection;

  const seekerWithResume = async () => {
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Seeker' });
    await insertRaw(harness.mongoose, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    return login(harness, seed);
  };
  const newJob = async (body = {}) => (await recruiter.request('POST', '/jobs', { body: { title: 'Backend engineer', description: DESCRIPTION, ...body } })).body;
  const setStatus = (session, id, status) => session.request('PATCH', `/jobs/${id}`, { body: { status } });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    const recruiterSeed = await createUserWithOrg(m, { role: 'recruiter', password: PASSWORD, name: 'Recruiter' });
    const adminUser = await createUser(m, { password: PASSWORD, name: 'Admin' });
    await createMembership(m, { orgId: recruiterSeed.organization.id, userId: adminUser.id, role: 'org_admin' });
    const otherSeed = await createUserWithOrg(m, { role: 'org_admin', password: PASSWORD, name: 'Other admin' });
    recruiter = await login(harness, recruiterSeed);
    admin = await login(harness, { user: adminUser, organization: recruiterSeed.organization });
    otherAdmin = await login(harness, otherSeed);
    seekerOne = await seekerWithResume();
    seekerTwo = await seekerWithResume();
    auditCollection = m.connection.collection('auditlogs');
  });
  afterAll(async () => {
    await harness.stop();
  });

  it('a draft cannot be applied to; publishing makes it open and applyable', async () => {
    const job = await newJob({ status: 'draft' });
    expect(job.status).toBe('draft');
    expect((await seekerOne.request('POST', `/jobs/${job.id}/apply`)).status).toBe(404);

    const published = await setStatus(recruiter, job.id, 'open');
    expect(published.status).toBe(200);
    expect(published.body.status).toBe('open');
    expect((await seekerOne.request('POST', `/jobs/${job.id}/apply`)).status).toBe(201);
  });

  it('closing stops new applications and keeps the existing one, which the recruiter can still move', async () => {
    const job = await newJob({ status: 'open' });
    const applied = await seekerOne.request('POST', `/jobs/${job.id}/apply`);
    expect(applied.status).toBe(201);

    const closed = await setStatus(recruiter, job.id, 'closed');
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('closed');

    expect((await seekerTwo.request('POST', `/jobs/${job.id}/apply`)).status).toBe(404);
    const moved = await recruiter.request('PATCH', `/jobs/${job.id}/applications/${applied.body.id}/status`, { body: { status: 'screening' } });
    expect(moved.status).toBe(200);
    expect(moved.body.status).toBe('screening');
    expect((await recruiter.request('GET', `/jobs/${job.id}`)).body.applicantCount).toBe(1);
  });

  it('a closed job can be reopened and takes applications again', async () => {
    const job = await newJob({ status: 'open' });
    await setStatus(recruiter, job.id, 'closed');
    const reopened = await setStatus(recruiter, job.id, 'open');
    expect(reopened.status).toBe(200);
    expect(reopened.body.status).toBe('open');
    expect((await seekerTwo.request('POST', `/jobs/${job.id}/apply`)).status).toBe(201);
  });

  it('no job goes back to draft once it has been open', async () => {
    const job = await newJob({ status: 'open' });
    const back = await setStatus(recruiter, job.id, 'draft');
    expect(back.status).toBe(409);
    expect(back.body.code).toBe('CONFLICT');
    await setStatus(recruiter, job.id, 'closed');
    expect((await setStatus(recruiter, job.id, 'draft')).status).toBe(409);
    expect((await recruiter.request('GET', `/jobs/${job.id}`)).body.status).toBe('closed');
  });

  it('setting the status it already has is accepted and changes nothing', async () => {
    const job = await newJob({ status: 'open' });
    expect((await setStatus(recruiter, job.id, 'open')).status).toBe(200);
  });

  it('editing keeps the status; optional fields can be cleared; the description cannot', async () => {
    const job = await newJob({ status: 'open', location: 'Berlin' });
    const cleared = await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { location: '' } });
    expect(cleared.status).toBe(200);
    expect(cleared.body.location).toBe('');
    expect(cleared.body.status).toBe('open');
    expect((await recruiter.request('GET', `/jobs/${job.id}`)).body.location).toBe('');
    expect((await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { description: '' } })).status).toBe(400);
    expect((await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { title: 'Senior backend engineer' } })).body.title).toBe('Senior backend engineer');
  });

  it('a status change is written to the audit log with from and to', async () => {
    const job = await newJob({ status: 'draft' });
    await setStatus(recruiter, job.id, 'open');
    const rows = await auditCollection.find({ action: 'job.status_changed', targetId: new harness.mongoose.Types.ObjectId(job.id) }).toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0].metadata).toMatchObject({ from: 'draft', to: 'open' });
  });

  it("another organization's administrator cannot change this job, and a seeker cannot either", async () => {
    const job = await newJob({ status: 'open' });
    expect((await setStatus(otherAdmin, job.id, 'closed')).status).toBe(404);
    expect((await seekerOne.request('PATCH', `/jobs/${job.id}`, { body: { status: 'closed' } })).status).toBe(403);
    expect((await recruiter.request('GET', `/jobs/${job.id}`)).body.status).toBe('open');
  });

  it("an administrator can change a job a recruiter created", async () => {
    const job = await newJob({ status: 'draft' });
    const asAdmin = await setStatus(admin, job.id, 'open');
    expect(asAdmin.status).toBe(200);
  });

  it('a close and an open request sent at once: no error, and the audit trail matches the status the job ends in', async () => {
    const job = await newJob({ status: 'open' });
    const [a, b] = await Promise.all([setStatus(recruiter, job.id, 'closed'), setStatus(admin, job.id, 'open')]);
    // Either the open request ran first (a no-op) and the close won, or the close landed first and the open request legitimately
    // reopened the job (closed to open), or it read the status under the close and was told to reload.
    expect(a.status).toBe(200);
    expect([200, 409]).toContain(b.status);
    const finalStatus = (await recruiter.request('GET', `/jobs/${job.id}`)).body.status;
    expect(['open', 'closed']).toContain(finalStatus);
    const changes = (await auditCollection.find({ action: 'job.status_changed', targetId: new harness.mongoose.Types.ObjectId(job.id) }).sort({ _id: 1 }).toArray()).map((r) => `${r.metadata.from}>${r.metadata.to}`);
    // Each audit entry is written after its own change commits, so two requests at once can insert theirs in either order; what must hold is
    // that the entries are exactly the transitions that happened, no more and no fewer.
    expect([...changes].sort()).toEqual(finalStatus === 'closed' ? ['open>closed'] : ['closed>open', 'open>closed']);
  });

  // LOST EDIT (review of 184ddf5): a request that loses the status race must never answer 200 without saving what it asked for.
  describe('an edit that races a status change', () => {
    afterEach(() => vi.restoreAllMocks());
    const jobRepository = () => require('../../src/modules/jobs/job.repository');
    const oid = (id) => new harness.mongoose.Types.ObjectId(id);
    // The service reads the job; then, before it writes, another request moves the job to `to` (written straight to the database).
    const raceTo = (jobId, to) => {
      const repo = jobRepository();
      const original = repo.findByIdScoped.bind(repo);
      vi.spyOn(repo, 'findByIdScoped').mockImplementationOnce(async (...args) => {
        const stale = await original(...args);
        await harness.mongoose.connection.collection('jobs').updateOne({ _id: oid(jobId) }, { $set: { status: to } });
        return stale;
      });
    };
    const stored = (id) => harness.mongoose.connection.collection('jobs').findOne({ _id: oid(id) });

    it('saves the new title even though the job was closed under it, and leaves it closed', async () => {
      const job = await newJob({ status: 'open' });
      raceTo(job.id, 'closed');
      const res = await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { title: 'New title' } });
      expect(res.status).toBe(200);
      expect(res.body.title).toBe('New title');
      const row = await stored(job.id);
      expect([row.title, row.status]).toEqual(['New title', 'closed']);
    });

    it('saves the title and the close when both were asked and someone else closed it first', async () => {
      const job = await newJob({ status: 'open' });
      raceTo(job.id, 'closed');
      const res = await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { title: 'Closing title', status: 'closed' } });
      expect(res.status).toBe(200);
      const row = await stored(job.id);
      expect([row.title, row.status]).toEqual(['Closing title', 'closed']);
    });

    it('does not reopen a job because the same request named the status it already had', async () => {
      const job = await newJob({ status: 'open' });
      raceTo(job.id, 'closed');
      const res = await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { title: 'Still closed', status: 'open' } });
      // the read said open, so "open" was no change; the close that landed meanwhile must stay
      expect(res.status).toBe(200);
      const row = await stored(job.id);
      expect([row.title, row.status]).toEqual(['Still closed', 'closed']);
    });

    it('retries a publish against the new status: a draft opened and closed meanwhile is reopened with the new text', async () => {
      const job = await newJob({ status: 'draft' });
      raceTo(job.id, 'closed');
      const res = await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { title: 'Publish title', status: 'open' } });
      expect(res.status).toBe(200);
      const row = await stored(job.id);
      expect([row.title, row.status]).toEqual(['Publish title', 'open']);
    });

    it('answers 409 and saves nothing when the move is no longer allowed from the new status', async () => {
      const job = await newJob({ status: 'open' });
      raceTo(job.id, 'draft'); // not reachable through the API; forces "closed from draft", which is not a move
      const res = await recruiter.request('PATCH', `/jobs/${job.id}`, { body: { title: 'Nope', status: 'closed' } });
      expect(res.status).toBe(409);
      expect((await stored(job.id)).title).not.toBe('Nope');
    });

    it('a request whose only change is a status that is already set stays a harmless no-op', async () => {
      const job = await newJob({ status: 'open' });
      raceTo(job.id, 'closed');
      const res = await setStatus(recruiter, job.id, 'closed');
      expect(res.status).toBe(200);
      expect((await stored(job.id)).status).toBe('closed');
    });
  });
});
