import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

// Deployment: RUN_WORKER_IN_API=true runs the queue workers and the sweeper inside the API process. Against a real Redis and MongoDB:
// they start next to the running API, stop cleanly, and after a "restart" the sweeper recovers a job that was left queued with no
// BullMQ job behind it (what a free Redis restart or a sleeping API leaves behind).
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');

describe('queue workers inside the API process', () => {
  let harness;
  let owner;
  const env = () => require('../../src/config/env');

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    owner = await createUserWithOrg(harness.mongoose, { role: 'seeker', name: 'Worker test' });
  });
  afterAll(async () => {
    await harness.stop();
  });

  it('start next to the API and stop cleanly; the API keeps answering, and a second stop does nothing', async () => {
    const { startBackgroundWorkers } = require('../../src/queue/background');
    const background = startBackgroundWorkers();
    try {
      expect(background.queues.length).toBeGreaterThanOrEqual(7);
      await new Promise((resolve) => setTimeout(resolve, 500));
      for (const w of background.workers) expect(w.isRunning()).toBe(true);
      expect((await harness.request('GET', '/health', { root: true })).status).toBe(200);
    } finally {
      await background.stop();
    }
    for (const w of background.workers) expect(w.isRunning()).toBe(false);
    await background.stop();
    expect((await harness.request('GET', '/health', { root: true })).status).toBe(200);
  });

  it('after a restart the sweeper recovers a job left queued with no BullMQ job', async () => {
    const { queues, bullJobId } = require('../../src/queue/queues');
    const { startBackgroundWorkers } = require('../../src/queue/background');
    const stranded = await insertRaw(harness.mongoose, 'AiJob', {
      orgId: owner.organization.id,
      type: 'ats-score',
      status: 'queued',
      createdBy: owner.user.id,
      payload: { v: 1, resumeId: 'r-stranded', versionId: 'v-stranded' },
      attempts: 0,
      createdAt: new Date(Date.now() - 3_600_000),
    });
    const id = bullJobId(stranded._id);
    expect(await queues['ats-score'].getJob(id)).toBeFalsy(); // nothing behind the row: that is the stranded state

    const saved = { interval: env().queue.sweepIntervalMs, age: env().queue.sweepAgeMs };
    env().queue.sweepIntervalMs = 200;
    env().queue.sweepAgeMs = 1000;
    const background = startBackgroundWorkers();
    try {
      let recovered = false;
      for (let i = 0; i < 60 && !recovered; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        const job = await queues['ats-score'].getJob(id);
        const row = await harness.mongoose.model('AiJob').collection.findOne({ _id: stranded._id });
        recovered = Boolean(job) || row.status !== 'queued'; // re-enqueued (and perhaps already picked up by the in-process worker)
      }
      expect(recovered).toBe(true);
    } finally {
      await background.stop();
      env().queue.sweepIntervalMs = saved.interval;
      env().queue.sweepAgeMs = saved.age;
    }
  });
});
