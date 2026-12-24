import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// TWO PEOPLE EDIT ONE JOB. The job carries `contentRev`, bumped only when title, location, employment type or description is written. A request
// that names the revision it read is refused with 409 STALE_EDIT when the text has changed since, and the answer carries the job as it is now.
// A request without it still works and the last write wins (documented in the API). Applying, withdrawing, matching, embedding, publishing and
// closing never change the revision, so none of them can make a form that was open at the time fail.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'Build and run backend services with node.js and mongodb for our hiring product.';
const OTHER_DESCRIPTION = 'Own the hiring pipeline end to end: node.js services, mongodb, queues and the people who use them.';

describe('editing a job: the revision (contentRev)', () => {
  let harness;
  let ada; // org_admin
  let bo; // org_admin, same organization
  let recruiter; // recruiter who did NOT create the job
  let outsider;
  let orgId;
  let queues;
  let QUEUE_NAMES;
  const db = (name) => harness.mongoose.model(name).collection;
  const oid = (hex) => harness.mongoose.Types.ObjectId.createFromHexString(String(hex));
  const rawJob = (id) => db('Job').findOne({ _id: oid(id) });
  const patch = (session, id, body) => session.request('PATCH', `/jobs/${id}`, { body });
  const newJob = async (body = {}) => (await ada.request('POST', '/jobs', { body: { title: 'Backend engineer', location: 'Berlin', description: DESCRIPTION, status: 'open', ...body } })).body;
  const seeker = async () => {
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Sam Seeker' });
    await insertRaw(harness.mongoose, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    return login(harness, seed);
  };
  const queued = async (queueName, match) => (await queues[queueName].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'])).filter(match);

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
  });
  afterAll(async () => {
    await harness.stop();
  });
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await harness.reset();
    const m = harness.mongoose;
    const seed = await createUserWithOrg(m, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    orgId = seed.organization.id;
    const boUser = await createUser(m, { password: PASSWORD, name: 'Bo Admin' });
    await createMembership(m, { orgId, userId: boUser.id, role: 'org_admin' });
    const recruiterUser = await createUser(m, { password: PASSWORD, name: 'Rae Recruiter' });
    await createMembership(m, { orgId, userId: recruiterUser.id, role: 'recruiter' });
    ada = await login(harness, seed);
    bo = await login(harness, { user: boUser, organization: { id: orgId } });
    recruiter = await login(harness, { user: recruiterUser, organization: { id: orgId } });
    outsider = await login(harness, await createUserWithOrg(m, { role: 'org_admin', password: PASSWORD, name: 'Out Sider' }));
  });

  it('a job is read with its revision, 0 for a new one', async () => {
    const job = await newJob();
    expect(job.contentRev).toBe(0);
    expect((await ada.request('GET', `/jobs/${job.id}`)).body.contentRev).toBe(0);
  });

  it('the older form no longer reverts the newer change: the second save is a 409 that carries the job as it is now, and writes nothing', async () => {
    const job = await newJob();
    const first = await patch(bo, job.id, { title: 'Staff backend engineer', contentRev: 0 });
    expect(first.status).toBe(200);
    expect(first.body.contentRev).toBe(1);

    const stale = await patch(ada, job.id, { description: OTHER_DESCRIPTION, contentRev: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body.code).toBe('STALE_EDIT');
    expect(stale.body.details.current).toMatchObject({ id: job.id, title: 'Staff backend engineer', description: DESCRIPTION, contentRev: 1 });
    const stored = await rawJob(job.id);
    expect([stored.title, stored.description, stored.contentRev]).toEqual(['Staff backend engineer', DESCRIPTION, 1]);
  });

  it('saving over it needs the NEW revision, so a third person\'s edit is still caught', async () => {
    const job = await newJob();
    await patch(bo, job.id, { title: 'B title', contentRev: 0 });
    const stale = await patch(ada, job.id, { description: OTHER_DESCRIPTION, contentRev: 0 });
    const retry = await patch(ada, job.id, { description: OTHER_DESCRIPTION, contentRev: stale.body.details.current.contentRev });
    expect(retry.status).toBe(200);
    expect(retry.body).toMatchObject({ title: 'B title', description: OTHER_DESCRIPTION, contentRev: 2 });
    // a third person who read revision 1 before the retry is refused
    expect((await patch(bo, job.id, { location: 'Remote', contentRev: 1 })).status).toBe(409);
  });

  it('only the fields that were sent are written: a change to the location leaves the title another person set', async () => {
    const job = await newJob();
    await patch(bo, job.id, { title: 'B title', contentRev: 0 });
    const res = await patch(ada, job.id, { location: 'Remote', contentRev: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'B title', location: 'Remote' });
  });

  it('without a revision the request still works and the last write wins (the documented behaviour for clients that do not send one)', async () => {
    const job = await newJob();
    expect((await patch(bo, job.id, { title: 'B title' })).status).toBe(200);
    const res = await patch(ada, job.id, { title: 'A title' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'A title', contentRev: 2 });
  });

  it('a job stored before the field existed counts as revision 0, and the first edit with 0 succeeds', async () => {
    const job = await newJob();
    await db('Job').updateOne({ _id: oid(job.id) }, { $unset: { contentRev: '' } });
    expect('contentRev' in (await rawJob(job.id))).toBe(false);
    expect((await ada.request('GET', `/jobs/${job.id}`)).body.contentRev).toBe(0);
    const res = await patch(ada, job.id, { title: 'Edited', contentRev: 0 });
    expect(res.status).toBe(200);
    expect(res.body.contentRev).toBe(1);
    expect((await patch(bo, job.id, { title: 'Late', contentRev: 0 })).status).toBe(409);
  });

  it('publishing, closing and reopening do not change the revision, and a form opened before them can still save', async () => {
    const job = await newJob({ status: 'draft' });
    for (const status of ['open', 'closed', 'open']) {
      const res = await patch(bo, job.id, { status });
      expect(res.status).toBe(200);
      expect(res.body.contentRev).toBe(0);
    }
    expect((await patch(ada, job.id, { title: 'Edited after the moves', contentRev: 0 })).status).toBe(200);
  });

  it('applying, withdrawing, matching and embedding do not change the revision, so none of them gives a form a false 409', async () => {
    const job = await newJob();
    const sam = await seeker();
    const quinn = await seeker();
    const application = (await sam.request('POST', `/jobs/${job.id}/apply`)).body;
    await quinn.request('POST', `/jobs/${job.id}/apply`);
    expect((await sam.request('POST', `/applications/${application.id}/withdraw`)).status).toBe(200);
    expect((await rawJob(job.id)).applicantCount).toBe(1);

    const trigger = await ada.request('POST', `/jobs/${job.id}/match`);
    expect(trigger.status).toBe(202);
    const [matching] = await queued(QUEUE_NAMES.JOB_MATCHING, (j) => j.data.aiJobId === trigger.body.jobId);
    await require('../../src/queue/processors/jobMatching.processor')(matching);
    expect(await db('MatchResult').countDocuments({ jobId: oid(job.id) })).toBe(1);

    for (const embed of await queued(QUEUE_NAMES.EMBED_JOB, (j) => String(j.data.jobId) === job.id)) await require('../../src/queue/processors/embedJob.processor')(embed);
    expect(await db('Embedding').countDocuments({ ownerId: oid(job.id) })).toBeGreaterThan(0);

    expect((await rawJob(job.id)).contentRev ?? 0).toBe(0);
    expect((await patch(ada, job.id, { title: 'Edited while people applied', contentRev: 0 })).status).toBe(200);
  });

  it('a request that is stale AND would lose a status race is a 409 STALE_EDIT at once: no second attempt, no write', async () => {
    const job = await newJob();
    const repo = require('../../src/modules/jobs/job.repository');
    const real = repo.updateJob.bind(repo);
    const spy = vi.spyOn(repo, 'updateJob').mockImplementation(async (...args) => {
      if (spy.mock.calls.length === 1) {
        // somebody else edits the text and closes the job between this request's read and its write
        await db('Job').updateOne({ _id: oid(job.id) }, { $set: { status: 'closed', title: 'Theirs' }, $inc: { contentRev: 1 } });
      }
      return real(...args);
    });
    const res = await patch(ada, job.id, { title: 'Mine', status: 'closed', contentRev: 0 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STALE_EDIT');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(res.body.details.current).toMatchObject({ title: 'Theirs', status: 'closed', contentRev: 1 });
    expect((await rawJob(job.id)).title).toBe('Theirs');
  });

  it('a request that is current but loses a status race is still retried against the new status, as before', async () => {
    const job = await newJob({ status: 'draft' });
    const repo = require('../../src/modules/jobs/job.repository');
    const real = repo.updateJob.bind(repo);
    const spy = vi.spyOn(repo, 'updateJob').mockImplementation(async (...args) => {
      if (spy.mock.calls.length === 1) await db('Job').updateOne({ _id: oid(job.id) }, { $set: { status: 'closed' } }); // status only; the text is untouched
      return real(...args);
    });
    const res = await patch(ada, job.id, { title: 'Mine', status: 'open', contentRev: 0 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ title: 'Mine', status: 'open', contentRev: 1 });
    expect(spy.mock.calls.length).toBeGreaterThan(1);
  });

  it('permissions come first: a recruiter who did not create the job gets 403 and no copy of the job, and another organization gets 404', async () => {
    const job = await newJob();
    await patch(bo, job.id, { title: 'B title', contentRev: 0 });
    const refused = await patch(recruiter, job.id, { title: 'Mine', contentRev: 0 });
    expect(refused.status).toBe(403);
    expect(JSON.stringify(refused.body)).not.toContain('B title');
    const elsewhere = await patch(outsider, job.id, { title: 'Mine', contentRev: 0 });
    expect(elsewhere.status).toBe(404);
    expect(JSON.stringify(elsewhere.body)).not.toContain('B title');
  });

  it('a revision that is not a whole number is a 400', async () => {
    const job = await newJob();
    expect((await patch(ada, job.id, { title: 'X1', contentRev: -1 })).status).toBe(400);
    expect((await patch(ada, job.id, { title: 'X1', contentRev: 1.5 })).status).toBe(400);
    expect((await patch(ada, job.id, { title: 'X1', contentRev: 'zero' })).status).toBe(400);
  });
});
