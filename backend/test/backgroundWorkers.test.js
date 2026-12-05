import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

const require = createRequire(import.meta.url);
const { startBackgroundWorkers } = require('../src/queue/background');
const { apiShutdownSteps } = require('../src/lib/apiShutdown');

// Deployment: the queue workers and the sweeper can run inside the API process (RUN_WORKER_IN_API=true). Without Redis here, fake workers
// prove the start/stop contract and the shutdown order; test/integration/backgroundWorkers.test.js does it against a real Redis.
const fakeWorker = (name, { failClose = false } = {}) => ({ name, close: vi.fn(async () => { if (failClose) throw new Error('close failed'); }) });
const fakeStarters = (opts = {}) => {
  const sweeper = { stop: vi.fn() };
  const ai = [fakeWorker('resume-parse', opts), fakeWorker('ats-score')];
  const notification = [fakeWorker('notification')];
  const analytics = fakeWorker('analytics');
  return { sweeper, ai, notification, analytics, starters: { ai: () => ai, notification: () => notification, analytics: () => analytics, sweeper: () => sweeper } };
};

describe('startBackgroundWorkers', () => {
  it('starts every worker and the sweeper, and names the queues', () => {
    const f = fakeStarters();
    const bg = startBackgroundWorkers({ starters: f.starters });
    expect(bg.queues).toEqual(['resume-parse', 'ats-score', 'notification', 'analytics']);
    expect(bg.sweeper).toBe(f.sweeper);
  });

  it('stop() halts the sweeper first, then closes every worker, and a second stop() does nothing', async () => {
    const f = fakeStarters();
    const bg = startBackgroundWorkers({ starters: f.starters });
    await bg.stop();
    expect(f.sweeper.stop).toHaveBeenCalledTimes(1);
    for (const w of [...f.ai, ...f.notification, f.analytics]) expect(w.close).toHaveBeenCalledTimes(1);
    expect(f.sweeper.stop.mock.invocationCallOrder[0]).toBeLessThan(f.ai[0].close.mock.invocationCallOrder[0]);
    await bg.stop();
    expect(f.sweeper.stop).toHaveBeenCalledTimes(1);
    expect(f.ai[0].close).toHaveBeenCalledTimes(1);
  });

  it('one worker failing to close does not stop the others from closing, and the failure is reported', async () => {
    const f = fakeStarters({ failClose: true }); // the first AI worker fails
    const bg = startBackgroundWorkers({ starters: f.starters });
    await expect(bg.stop()).rejects.toThrow('close failed');
    expect(f.ai[1].close).toHaveBeenCalledTimes(1);
    expect(f.analytics.close).toHaveBeenCalledTimes(1);
  });
});

describe('the API shutdown order', () => {
  const deps = () => {
    const calls = [];
    const server = http.createServer();
    return {
      calls,
      server,
      args: {
        drainMs: 0,
        server,
        disconnectDb: async () => calls.push('mongodb'),
        cacheConnection: { quit: async () => calls.push('redis-cache') },
        queueConnection: { quit: async () => calls.push('redis-queue') },
      },
    };
  };
  const run = async (steps, calls) => {
    for (const step of steps) {
      await step.run();
      calls.push(`done:${step.name}`);
    }
  };

  it('without in-process workers: drain, http, then the data connections', () => {
    const d = deps();
    expect(apiShutdownSteps({ ...d.args, background: null }).map((s) => s.name)).toEqual(['drain', 'http', 'mongodb', 'redis-cache', 'redis-queue']);
    d.server.close();
  });

  it('with in-process workers: they stop after the last request is served and BEFORE the connections they use close', async () => {
    const d = deps();
    await new Promise((resolve) => d.server.listen(0, '127.0.0.1', resolve));
    const background = { stop: vi.fn(async () => d.calls.push('workers-stopped')) };
    const steps = apiShutdownSteps({ ...d.args, background });
    expect(steps.map((s) => s.name)).toEqual(['drain', 'http', 'queue-workers', 'mongodb', 'redis-cache', 'redis-queue']);
    await run(steps, d.calls);
    expect(background.stop).toHaveBeenCalledTimes(1);
    expect(d.calls.indexOf('workers-stopped')).toBeLessThan(d.calls.indexOf('mongodb'));
    expect(d.server.listening).toBe(false);
  });
});
