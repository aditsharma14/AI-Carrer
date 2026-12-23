import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// A WITHDRAWAL DURING MATCHING. The matching run loads the job's applications, scores them (slow: it calls the model), then writes the
// scores. A candidate who withdraws in between must not get a score back: the withdrawal deleted it, and the run must not write it again.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'Build and run backend services with node.js and mongodb for our hiring product.';

describe('a withdrawal while matching is running', () => {
  let harness;
  let ObjectId;
  let recruiter;
  let job;
  let queues;
  let QUEUE_NAMES;
  const db = (name) => harness.mongoose.model(name).collection;

  const seeker = async (name) => {
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name });
    await insertRaw(harness.mongoose, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    return { ...(await login(harness, seed)), seed };
  };

  beforeAll(async () => {
    harness = await startHarness();
    ObjectId = harness.mongoose.Types.ObjectId;
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
  });
  afterAll(async () => {
    await harness.stop();
  });
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await harness.reset();
    recruiter = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' }));
    job = (await recruiter.request('POST', '/jobs', { body: { title: 'Backend engineer', location: 'Berlin', description: DESCRIPTION, status: 'open' } })).body;
  });

  // Runs the matching job the recruiter triggered. `duringScoring` runs after the applications were loaded and before the scores are written.
  async function runMatching(duringScoring) {
    const jobMatcher = require('../../src/ai/services/jobMatcher.service');
    const real = jobMatcher.matchApplicationsToJob;
    vi.spyOn(jobMatcher, 'matchApplicationsToJob').mockImplementation(async (input) => {
      const results = await real(input);
      await duringScoring();
      return results;
    });
    const trigger = await recruiter.request('POST', `/jobs/${job.id}/match`);
    expect(trigger.status).toBe(202);
    const queued = (await queues[QUEUE_NAMES.JOB_MATCHING].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'])).find((j) => j.data.aiJobId === trigger.body.jobId);
    expect(queued).toBeTruthy();
    await require('../../src/queue/processors/jobMatching.processor')(queued);
    await queued.remove().catch(() => {});
  }

  it('does not give the withdrawn candidate a score or a place in the ranking, and still scores the others', async () => {
    const sam = await seeker('Sam Seeker');
    const quinn = await seeker('Quinn Seeker');
    const samApplication = (await sam.request('POST', `/jobs/${job.id}/apply`)).body;
    const quinnApplication = (await quinn.request('POST', `/jobs/${job.id}/apply`)).body;

    await runMatching(async () => {
      expect((await sam.request('POST', `/applications/${samApplication.id}/withdraw`)).status).toBe(200);
    });

    expect(await db('MatchResult').countDocuments({ applicationId: new ObjectId(samApplication.id) })).toBe(0);
    expect(await db('MatchResult').countDocuments({ applicationId: new ObjectId(quinnApplication.id) })).toBe(1);
    const shown = (await recruiter.request('GET', `/jobs/${job.id}/candidates`)).body.items;
    expect(shown.map((c) => c.id)).toEqual([quinn.userId]);
    expect((await recruiter.request('GET', `/candidates/${sam.userId}?jobId=${job.id}`)).status).toBe(404);
  });

  it('does not bring back a score when the only application is withdrawn during the run', async () => {
    const sam = await seeker('Sam Seeker');
    const application = (await sam.request('POST', `/jobs/${job.id}/apply`)).body;
    await runMatching(async () => {
      await sam.request('POST', `/applications/${application.id}/withdraw`);
    });
    expect(await db('MatchResult').countDocuments({ jobId: new ObjectId(job.id) })).toBe(0);
    expect((await recruiter.request('GET', `/jobs/${job.id}/candidates`)).body.items).toEqual([]);
  });

  it('a run with no withdrawal still stores every score', async () => {
    const sam = await seeker('Sam Seeker');
    const quinn = await seeker('Quinn Seeker');
    await sam.request('POST', `/jobs/${job.id}/apply`);
    await quinn.request('POST', `/jobs/${job.id}/apply`);
    await runMatching(async () => {});
    expect(await db('MatchResult').countDocuments({ jobId: new ObjectId(job.id) })).toBe(2);
  });
});
