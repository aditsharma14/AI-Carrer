import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg } = require('./support/factories');

// Audit round 1, M1 and M2. The lease is the AiJob row's updatedAt. A handler that runs longer than the lease used to look like a dead
// worker: the sweeper set the row 'queued', the worker's own complete() then matched nothing, and the finished BullMQ job (kept an hour)
// hid the queued row from the sweeper. Now a live worker renews the lease with a heartbeat, every claim has its own token that heartbeat,
// complete, release and markFailed must present, and a job that is reclaimed too often is stopped for review.
// Real MongoDB, real Redis, real BullMQ workers (in this process and in child processes that are killed).
describe('the lease: heartbeat, claim token, reclaim limit', { timeout: 120000 }, () => {
  let harness;
  let env;
  let jobs;
  let queues;
  let bullJobId;
  let sweepOnce;
  let runAiJob;
  let Worker;
  let owner;
  const workers = [];
  const children = [];
  const coll = () => harness.mongoose.connection.collection('aijobs');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (fn, ms = 30000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (Date.now() > end) throw new Error('timed out');
      await sleep(50);
    }
  };
  const saved = {};

  async function newJob(overrides = {}) {
    const row = await jobs.create({ orgId: owner.organization.id, type: 'ats-score', createdBy: owner.user.id, payload: { v: 1 } });
    if (Object.keys(overrides).length) await coll().updateOne({ _id: row._id }, { $set: overrides });
    return row;
  }
  async function enqueue(row) {
    await queues['ats-score'].add('score', { v: 1, aiJobId: String(row._id), orgId: String(owner.organization.id) }, { jobId: bullJobId(row._id) });
  }
  function startWorker(handler) {
    const w = new Worker('ats-score', runAiJob('ats-score', handler), { connection: require('../../src/queue/connection').queueConnection, concurrency: 5 });
    workers.push(w);
    return w;
  }
  function spawnWorker(mode) {
    const child = spawn(process.execPath, [path.resolve(__dirname, 'support/lostWorker.js')], {
      cwd: path.resolve(__dirname, '../..'),
      env: { ...process.env, LOST_WORKER_MODE: mode, LOG_LEVEL: 'error' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const out = { text: '', exit: null };
    child.stdout.on('data', (d) => (out.text += d));
    child.stderr.on('data', (d) => (out.text += d));
    child.once('exit', (code, sig) => (out.exit = sig || code));
    children.push(child);
    return { child, out };
  }

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, bullJobId } = require('../../src/queue/queues'));
    ({ sweepOnce } = require('../../src/queue/sweeper'));
    ({ runAiJob } = require('../../src/queue/runAiJob'));
    ({ Worker } = require('bullmq'));
    jobs = require('../../src/modules/aiJobs/aiJob.repository');
    env = require('../../src/config/env');
    Object.assign(saved, env.queue);
  });
  beforeEach(async () => {
    // a worker left over from the previous test would take this test's job
    await Promise.all(workers.splice(0).map((w) => w.close(true).catch(() => {})));
    for (const c of children.splice(0)) if (c.exitCode === null) c.kill('SIGKILL');
    await harness.reset();
    await queues['ats-score'].obliterate({ force: true });
    owner = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    Object.assign(env.queue, saved);
  });
  afterAll(async () => {
    for (const c of children) if (c.exitCode === null) c.kill('SIGKILL');
    await Promise.all(workers.map((w) => w.close(true).catch(() => {})));
    await queues['ats-score'].obliterate({ force: true }).catch(() => {});
    Object.assign(env.queue, saved);
    await harness.stop();
  });

  it('a claim has its own token, and heartbeat, complete, release and markFailed all refuse any other', async () => {
    const org = owner.organization.id;
    const row = await newJob();
    const first = await jobs.claim(org, row._id, { leaseMs: 60000 });
    expect(first.claimToken).toEqual(expect.any(String));
    expect(first.claimToken.length).toBeGreaterThanOrEqual(16);

    for (const wrong of ['not-the-token', '', undefined, null]) {
      expect(await jobs.heartbeat(org, row._id, wrong)).toBeNull();
      expect(await jobs.complete(org, row._id, { x: 1 }, wrong)).toBeNull();
      expect(await jobs.release(org, row._id, 'e', wrong)).toBeNull();
      expect(await jobs.markFailed(org, row._id, 'e', wrong)).toBeNull();
    }
    expect(await coll().findOne({ _id: row._id })).toMatchObject({ status: 'processing', claimToken: first.claimToken });

    // the heartbeat moves the lease forward, only for the holder, only in its own organization
    const before = (await coll().findOne({ _id: row._id })).updatedAt;
    await sleep(20);
    const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    expect(await jobs.heartbeat(other.organization.id, row._id, first.claimToken)).toBeNull();
    expect(await jobs.heartbeat(org, row._id, first.claimToken)).not.toBeNull();
    expect((await coll().findOne({ _id: row._id })).updatedAt.getTime()).toBeGreaterThan(before.getTime());

    // a newer claim (the lease ran out) gets a new token; the old holder is refused from then on
    await coll().updateOne({ _id: row._id }, { $set: { updatedAt: new Date(Date.now() - 120000) } });
    const second = await jobs.claim(org, row._id, { leaseMs: 60000 });
    expect(second.claimToken).not.toBe(first.claimToken);
    expect(await jobs.heartbeat(org, row._id, first.claimToken)).toBeNull();
    expect(await jobs.complete(org, row._id, { stale: true }, first.claimToken)).toBeNull();
    expect(await jobs.markFailed(org, row._id, 'stale', first.claimToken)).toBeNull();
    expect(await jobs.release(org, row._id, 'stale', first.claimToken)).toBeNull();
    expect(await jobs.complete(org, row._id, { fresh: true }, second.claimToken)).toMatchObject({ status: 'done', result: { fresh: true } });
  });

  it('reclaimExpired and failExhausted split on the reclaim count, only for an expired row, only inside its own organization', async () => {
    const org = owner.organization.id;
    const other = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    const old = new Date(Date.now() - 60000);
    const cutoff = new Date(Date.now() - 30000);
    const atLimit = await newJob({ status: 'processing', claimToken: 't', reclaims: 2, updatedAt: old });
    const below = await newJob({ status: 'processing', claimToken: 't', reclaims: 1, updatedAt: old });
    // below the limit: reclaimed (counted), not failed
    expect(await jobs.failExhausted(org, below._id, cutoff, 3)).toBeNull();
    expect(await jobs.reclaimExpired(org, below._id, cutoff, { maxReclaims: 3 })).toMatchObject({ status: 'queued', reclaims: 2, claimToken: null });
    // at the limit: not reclaimed, failed with the message; another organization changes nothing
    expect(await jobs.reclaimExpired(org, atLimit._id, cutoff, { maxReclaims: 2 })).toBeNull();
    expect(await jobs.failExhausted(other.organization.id, atLimit._id, cutoff, 2)).toBeNull();
    expect(await jobs.failExhausted(org, atLimit._id, new Date(Date.now() - 120000), 2)).toBeNull(); // lease not expired at that cutoff
    expect(await jobs.failExhausted(org, atLimit._id, cutoff, 2)).toMatchObject({ status: 'failed_needs_review', error: expect.stringMatching(/lost 3 times.*needs review/) });
    expect(await jobs.failExhausted(org, atLimit._id, cutoff, 2)).toBeNull(); // once
    // a takeover by claim() counts too, and is refused at the limit
    const crashed = await newJob({ status: 'processing', claimToken: 't', reclaims: 2, updatedAt: old });
    expect(await jobs.claim(org, crashed._id, { leaseMs: 30000, maxReclaims: 2 })).toBeNull();
    expect(await jobs.claim(org, crashed._id, { leaseMs: 30000, maxReclaims: 3 })).toMatchObject({ reclaims: 3, attempts: 1 });
  });

  it('a handler that outlives the lease keeps it with the heartbeat, is never reclaimed, and ends done, once', async () => {
    env.queue.leaseMs = 600;
    env.queue.heartbeatMs = 150;
    const row = await newJob();
    let started = 0;
    startWorker(async () => {
      started += 1;
      await sleep(2500); // four times the lease
      return { score: 9 };
    });
    await enqueue(row);
    const sweeps = [];
    const end = Date.now() + 8000;
    let current;
    while (Date.now() < end) {
      await sleep(250);
      sweeps.push(await sweepOnce({ olderThanMs: 100, leaseMs: 600 }));
      current = await coll().findOne({ _id: row._id });
      if (current.status === 'done') break;
    }
    expect(current).toMatchObject({ status: 'done', result: { score: 9 }, lastError: null });
    expect(started).toBe(1);
    expect(current.attempts).toBe(1);
    expect(current.reclaims ?? 0).toBe(0);
    expect(sweeps.reduce((n, s) => n + s.reclaimed, 0)).toBe(0);
  });

  it('a stale worker (heartbeat lost) cannot overwrite the newer claim, and the row is never left queued behind its finished BullMQ job', async () => {
    env.queue.leaseMs = 400;
    env.queue.heartbeatMs = 3_600_000; // this worker never renews: from the sweeper it looks dead, although it is alive
    const row = await newJob();
    let release;
    const gate = new Promise((r) => (release = r));
    startWorker(async () => {
      await gate;
      return { who: 'stale worker' };
    });
    await enqueue(row);
    await until(async () => (await coll().findOne({ _id: row._id })).status === 'processing');
    await sleep(500);
    await sweepOnce({ olderThanMs: 60000, leaseMs: 400 }); // its BullMQ job is still active, so nothing is added: the row is put back to queued
    expect(await coll().findOne({ _id: row._id })).toMatchObject({ status: 'queued', reclaims: 1, claimToken: null });

    // a newer worker takes it, then the stale one finishes: its write must be refused
    const newer = await jobs.claim(owner.organization.id, row._id, { leaseMs: 400 });
    expect(newer).toMatchObject({ status: 'processing' });
    release();
    await until(async () => (await (await queues['ats-score'].getJob(bullJobId(row._id)))?.getState()) === 'completed');
    expect(await coll().findOne({ _id: row._id })).toMatchObject({ status: 'processing', claimToken: newer.claimToken });
    expect((await coll().findOne({ _id: row._id })).result ?? null).toBeNull();
    expect(await jobs.complete(owner.organization.id, row._id, { who: 'newer worker' }, newer.claimToken)).toMatchObject({ status: 'done', result: { who: 'newer worker' } });

    // and when nobody takes over: reclaimed row + finished BullMQ job -> the sweeper removes the dead job and queues a new one
    const row2 = await newJob();
    await enqueue(row2);
    await until(async () => (await coll().findOne({ _id: row2._id })).status === 'done');
    await coll().updateOne({ _id: row2._id }, { $set: { status: 'queued', claimToken: null, result: null, updatedAt: new Date(Date.now() - 3_600_000) } });
    expect(await (await queues['ats-score'].getJob(bullJobId(row2._id))).getState()).toBe('completed');
    const s2 = await sweepOnce({ olderThanMs: 60000, leaseMs: 400 });
    expect(s2).toMatchObject({ found: 1, requeued: 1 });
    await until(async () => (await coll().findOne({ _id: row2._id })).status === 'done');
  });

  it('a dead worker is still recovered: killed mid-job, reclaimed once, finished by the next worker', async () => {
    env.queue.leaseMs = 700;
    const row = await newJob();
    await enqueue(row);
    const dying = spawnWorker('die');
    await until(() => dying.out.exit !== null, 40000);
    expect(dying.out.text).toContain('HANDLER');
    expect(await coll().findOne({ _id: row._id })).toMatchObject({ status: 'processing' });
    await sleep(800);
    await sweepOnce({ olderThanMs: 60000, leaseMs: 700 }); // BullMQ still holds the dead worker's job as active: only the row is put back
    expect(await coll().findOne({ _id: row._id })).toMatchObject({ status: 'queued', reclaims: 1 });
    const healthy = spawnWorker('ok');
    await until(async () => (await coll().findOne({ _id: row._id })).status === 'done', 40000);
    expect(await coll().findOne({ _id: row._id })).toMatchObject({ status: 'done', result: { score: 7 }, reclaims: 1 });
    expect(healthy.out.text).toContain('HANDLER');
  });

  it('M2: a job that kills its worker on every delivery is stopped at the limit with a clear message, and not delivered again', async () => {
    env.queue.leaseMs = 700;
    env.queue.maxReclaims = 3;
    const row = await newJob();
    await enqueue(row);
    let deliveries = 0;
    let final;
    // The sweeper runs on a timer in a real worker; here it runs while the test waits, as it would.
    const sweepWhile = async (condition, ms) => {
      const end = Date.now() + ms;
      while (!(await condition())) {
        if (Date.now() > end) {
          const j = await queues['ats-score'].getJob(bullJobId(row._id));
          throw new Error(`timed out: row ${JSON.stringify(await coll().findOne({ _id: row._id }))} bull ${j ? await j.getState() : 'none'} deliveries ${deliveries}`);
        }
        await sweepOnce({ olderThanMs: 300, leaseMs: 700 });
        await sleep(300);
      }
    };
    for (let round = 1; round <= 12 && !final; round += 1) {
      const w = spawnWorker('die');
      await sweepWhile(() => w.out.exit !== null, 40000);
      deliveries += (w.out.text.match(/HANDLER/g) || []).length;
      await sweepWhile(async () => (await coll().findOne({ _id: row._id })).status !== 'processing', 15000);
      const r = await coll().findOne({ _id: row._id });
      if (r.status === 'failed_needs_review') final = r;
    }
    expect(final).toBeTruthy();
    expect(final.reclaims).toBe(3);
    expect(deliveries).toBe(4); // the first run and three reclaims; then it stops
    expect(final.error).toMatch(/lost 4 times/); // deliveries 4: the message counts what happened (audit round 2, m2)
    expect(final.error).toMatch(/needs review/);
    // a worker that starts afterwards is not given it again
    const after = spawnWorker('ok');
    await until(() => after.out.text.includes('READY'), 40000);
    await sleep(1500);
    await sweepOnce({ olderThanMs: 300, leaseMs: 700 });
    expect(after.out.text).not.toContain('HANDLER');
    expect(await coll().findOne({ _id: row._id })).toMatchObject({ status: 'failed_needs_review' });
  });
});
