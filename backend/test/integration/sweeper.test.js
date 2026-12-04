import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');

// DATA-03, the recoverable enqueue: an AiJob row that is still 'queued' with no
// BullMQ job behind it (the process died between the two writes, or Redis lost
// it) is put back on the real queue by the sweeper, exactly once, however often
// the sweeper runs.
describe('the sweeper re-enqueues stranded AiJobs', () => {
  let harness;
  let queues;
  let sweepOnce;
  let bullJobId;
  let owner;
  const added = [];

  const hoursAgo = (h) => new Date(Date.now() - h * 3_600_000);
  const queuedAiJob = (overrides = {}) =>
    insertRaw(harness.mongoose, 'AiJob', {
      orgId: owner.organization.id,
      type: 'ats-score',
      status: 'queued',
      createdBy: owner.user.id,
      payload: { v: 1, resumeId: 'r1', versionId: 'v1' },
      attempts: 0,
      ...overrides,
    });
  const bullJobsFor = async (aiJob) => {
    const jobs = await queues['ats-score'].getJobs(['waiting', 'delayed', 'active', 'prioritized', 'paused', 'completed', 'failed']);
    return jobs.filter((j) => j.id === bullJobId(aiJob._id));
  };

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    ({ queues } = require('../../src/queue/queues'));
    ({ sweepOnce } = require('../../src/queue/sweeper'));
    ({ bullJobId } = require('../../src/queue/queues'));
    owner = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
  });
  afterAll(async () => {
    for (const aiJob of added) for (const job of await bullJobsFor(aiJob)) await job.remove().catch(() => {});
    await harness.stop();
  });

  it('an old queued AiJob with no BullMQ job is enqueued once; a second run adds nothing', async () => {
    const stranded = await queuedAiJob({ createdAt: hoursAgo(2), updatedAt: hoursAgo(2) });
    added.push(stranded);
    expect(await bullJobsFor(stranded)).toHaveLength(0);

    const first = await sweepOnce({ olderThanMs: 5 * 60_000 });
    expect(first).toMatchObject({ found: 1, requeued: 1, alreadyQueued: 0, failed: 0 });
    const jobs = await bullJobsFor(stranded);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].name).toBe('score');
    expect(jobs[0].data).toMatchObject({ aiJobId: String(stranded._id), orgId: String(owner.organization.id), resumeId: 'r1', v: 1 });

    const second = await sweepOnce({ olderThanMs: 5 * 60_000 });
    expect(second).toMatchObject({ found: 1, requeued: 0, alreadyQueued: 1, failed: 0 });
    expect(await bullJobsFor(stranded)).toHaveLength(1);
  });

  it('leaves a recent queued AiJob alone, and one that is not queued', async () => {
    const recent = await queuedAiJob();
    const done = await queuedAiJob({ status: 'done', updatedAt: hoursAgo(3) });
    added.push(recent, done);

    const run = await sweepOnce({ olderThanMs: 5 * 60_000 });

    expect(run.requeued).toBe(0);
    expect(await bullJobsFor(recent)).toHaveLength(0);
    expect(await bullJobsFor(done)).toHaveLength(0);
  });

  it('two sweepers at the same moment still enqueue it once', async () => {
    const stranded = await queuedAiJob({ createdAt: hoursAgo(4), updatedAt: hoursAgo(4) });
    added.push(stranded);

    await Promise.all([sweepOnce({ olderThanMs: 60_000 }), sweepOnce({ olderThanMs: 60_000 })]);

    expect(await bullJobsFor(stranded)).toHaveLength(1);
  });
});
