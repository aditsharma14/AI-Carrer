import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import path from 'node:path';

// R2: graceful lifecycle, against real processes, a real MongoDB and a real Redis. SIGTERM drains HTTP and lets a running job finish;
// SIGKILL mid-job loses nothing (BullMQ re-queues the stalled job) and the completion is recorded once. POSIX signals only: Windows
// has no SIGTERM handlers, so these run in CI (Linux) and are skipped on a developer's Windows machine.
const require = createRequire(import.meta.url);
const { Queue } = require('bullmq');
const mongoose = require('mongoose');
const { createConnection } = require('../../src/config/redis');

const FIXTURE = path.resolve(__dirname, 'support/lifecycleFixture.js');
const posix = process.platform !== 'win32';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function start(mode, extraEnv = {}) {
  const child = spawn(process.execPath, [FIXTURE], {
    env: { ...process.env, FIXTURE_MODE: mode, SHUTDOWN_DRAIN_MS: '1500', ...extraEnv },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  const waiters = [];
  child.stdout.on('data', (d) => { out += d; waiters.forEach((w) => w()); });
  child.stderr.on('data', (d) => { err += d; });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  const waitFor = (text, timeoutMs = 30000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for "${text}"; stdout=${out.slice(-300)} stderr=${err.slice(-300)}`)), timeoutMs);
    const check = () => { if (out.includes(text)) { clearTimeout(timer); resolve(out); } };
    waiters.push(check);
    check();
  });
  return { child, exited, waitFor, output: () => out };
}

describe.skipIf(!posix)('graceful lifecycle (real processes)', () => {
  let conn;
  let probe;
  const queues = [];

  beforeAll(async () => {
    conn = await mongoose.createConnection(process.env.MONGODB_URI).asPromise();
    probe = conn.collection('lifecycle_probe');
    await probe.deleteMany({});
  });
  afterAll(async () => {
    await probe.deleteMany({});
    await conn.close();
    for (const queue of queues) {
      await queue.obliterate({ force: true }).catch(() => {});
      await queue.close();
    }
  });

  it('SIGTERM mid-request: /ready flips to 503, requests in flight (including one that arrives during the drain) complete, then it exits 0', async () => {
    const api = start('api');
    const listening = await api.waitFor('LISTENING');
    const base = `http://127.0.0.1:${listening.match(/LISTENING (\d+)/)[1]}`;
    expect((await fetch(`${base}/ready`)).status).toBe(200);

    const first = fetch(`${base}/work/a`, { method: 'POST' });
    await sleep(300);
    api.child.kill('SIGTERM');
    await sleep(300);
    const ready = await fetch(`${base}/ready`);
    expect(ready.status).toBe(503);
    expect((await ready.json()).status).toBe('shutting_down');
    const second = fetch(`${base}/work/b`, { method: 'POST' }); // still inside the drain window: accepted and finished

    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(await api.exited).toEqual({ code: 0, signal: null });
    expect(await probe.countDocuments({ _id: { $in: ['work:a', 'work:b'] } })).toBe(2);
    await expect(fetch(`${base}/ready`)).rejects.toThrow(); // the port is closed
  }, 60000);

  it('SIGTERM mid-job: the running job finishes before exit, once, and is not run again', async () => {
    const queueName = `lifecycle-term-${Date.now()}`;
    const queue = new Queue(queueName, { connection: createConnection() });
    queues.push(queue);
    const worker = start('worker', { FIXTURE_QUEUE: queueName });
    await worker.waitFor('WORKER READY');
    const job = await queue.add('work', {}, { attempts: 3 });
    for (let i = 0; i < 100 && !(await probe.findOne({ _id: `${queueName}:started:${job.id}` })); i += 1) await sleep(100);
    expect(await probe.findOne({ _id: `${queueName}:started:${job.id}` })).toBeTruthy();

    worker.child.kill('SIGTERM');
    expect(await worker.exited).toEqual({ code: 0, signal: null });
    expect((await probe.findOne({ _id: `${queueName}:done:${job.id}` })).n).toBe(1);
    expect((await probe.findOne({ _id: `${queueName}:started:${job.id}` })).n).toBe(1);
    expect(await job.getState()).toBe('completed');
  }, 60000);

  it('SIGKILL mid-job: the job is re-queued, finished by the next worker, and its completion is recorded once', async () => {
    const queueName = `lifecycle-kill-${Date.now()}`;
    const queue = new Queue(queueName, { connection: createConnection() });
    queues.push(queue);
    const first = start('worker', { FIXTURE_QUEUE: queueName });
    await first.waitFor('WORKER READY');
    const job = await queue.add('work', {}, { attempts: 3 });
    for (let i = 0; i < 100 && !(await probe.findOne({ _id: `${queueName}:started:${job.id}` })); i += 1) await sleep(100);
    first.child.kill('SIGKILL');
    await first.exited;
    expect(await probe.findOne({ _id: `${queueName}:done:${job.id}` })).toBeNull(); // died before finishing: nothing was recorded as done

    const second = start('worker', { FIXTURE_QUEUE: queueName });
    await second.waitFor('WORKER READY');
    for (let i = 0; i < 300 && !(await probe.findOne({ _id: `${queueName}:done:${job.id}` })); i += 1) await sleep(100);
    const done = await probe.findOne({ _id: `${queueName}:done:${job.id}` });
    expect(done, 'the stalled job must be picked up again').toBeTruthy();
    expect(done.n).toBe(1); // completed exactly once
    expect((await probe.findOne({ _id: `${queueName}:started:${job.id}` })).n).toBe(2); // at-least-once delivery: it started twice, so side effects must be idempotent
    second.child.kill('SIGTERM');
    expect((await second.exited).code).toBe(0);
  }, 90000);
});
