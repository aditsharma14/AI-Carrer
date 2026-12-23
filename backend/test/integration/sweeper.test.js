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

  // Found by the worker-kill drill (docs/DRILLS.md): a worker killed while it held jobs left their rows 'processing'. BullMQ gave up on
  // them (the redelivery found the lease still running and failed), nothing set them back, and the user's poll never ended.
  describe('a job whose worker died while holding it', () => {
    const LEASE_MS = 10 * 60_000;
    const processingAiJob = (updatedAt) => queuedAiJob({ status: 'processing', attempts: 1, createdAt: updatedAt, updatedAt });
    const rowOf = (aiJob) => harness.mongoose.connection.db.collection('aijobs').findOne({ _id: aiJob._id });

    it('is put back to queued and onto the queue once its lease has run out', async () => {
      const dead = await processingAiJob(hoursAgo(1));
      added.push(dead);

      const run = await sweepOnce({ olderThanMs: 5 * 60_000, leaseMs: LEASE_MS });

      expect(run).toMatchObject({ reclaimed: 1, failed: 0 });
      expect((await rowOf(dead)).status).toBe('queued');
      expect(await bullJobsFor(dead)).toHaveLength(1);
    });

    it('is left alone while its lease is still running (a slow job is not a dead one)', async () => {
      const slow = await processingAiJob(new Date(Date.now() - 60_000));
      added.push(slow);

      const run = await sweepOnce({ olderThanMs: 5 * 60_000, leaseMs: LEASE_MS });

      expect(run.reclaimed).toBe(0);
      expect((await rowOf(slow)).status).toBe('processing');
      expect(await bullJobsFor(slow)).toHaveLength(0);
    });

    // Audit round 2 m4 (mutant M11): BullMQ ignores an add whose id it still keeps, so a reclaimed row whose old BullMQ job has finished
    // is put back on the queue only if the sweeper removes that finished job first. Without the removal the row says queued, the
    // summary says nothing was reclaimed and the queue holds only the completed job, so nobody would ever run it.
    it('a reclaimed row whose old BullMQ job already finished is put back as a waiting job, not left behind the finished one', async () => {
      const { Worker } = require('bullmq');
      const { queueConnection } = require('../../src/queue/connection');
      const dead = await processingAiJob(hoursAgo(1));
      added.push(dead);
      const id = bullJobId(dead._id);
      await queues['ats-score'].add('score', { aiJobId: String(dead._id), orgId: String(owner.organization.id) }, { jobId: id });
      // a bare worker that finishes the BullMQ job and touches nothing else, so the row stays 'processing' with an expired lease
      const worker = new Worker('ats-score', async (job) => (job.id === id ? 'finished' : new Promise(() => {})), { connection: queueConnection, concurrency: 50 }); // other tests leave waiting jobs; they hang here so only this one finishes
      try {
        for (let i = 0; i < 100 && (await (await queues['ats-score'].getJob(id)).getState()) !== 'completed'; i += 1) await new Promise((r) => setTimeout(r, 50));
      } finally {
        await worker.close(true);
      }
      expect(await (await queues['ats-score'].getJob(id)).getState()).toBe('completed');

      const run = await sweepOnce({ olderThanMs: 5 * 60_000, leaseMs: LEASE_MS });

      expect(run).toMatchObject({ reclaimed: 1, failed: 0 });
      expect((await rowOf(dead)).status).toBe('queued');
      expect(await (await queues['ats-score'].getJob(id)).getState()).toBe('waiting');
    });

    it('two sweepers at the same moment reclaim it once', async () => {
      const dead = await processingAiJob(hoursAgo(2));
      added.push(dead);

      const runs = await Promise.all([sweepOnce({ olderThanMs: 5 * 60_000, leaseMs: LEASE_MS }), sweepOnce({ olderThanMs: 5 * 60_000, leaseMs: LEASE_MS })]);

      expect(runs.reduce((n, r) => n + r.reclaimed, 0)).toBe(1);
      expect(await bullJobsFor(dead)).toHaveLength(1);
    });
  });
});
