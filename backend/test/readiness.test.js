import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import express from 'express';

const require = createRequire(import.meta.url);
const health = require('../src/lib/health');

const mongoUp = { connection: { readyState: 1, db: { admin: () => ({ ping: async () => ({ ok: 1 }) }) } } };
const mongoDown = { connection: { readyState: 0 } };
const pong = { ping: async () => 'PONG' };
const refused = { ping: async () => { throw new Error('ECONNREFUSED'); } };
const ai = (breakerState = null) => ({ url: 'http://ai.test:5001', breakerState: () => breakerState });
const up = { mongoose: mongoUp, redis: pong, queue: pong, aiService: null };

beforeEach(() => { health.resetShuttingDown(); health.resetAiProbe(); });
afterEach(() => vi.restoreAllMocks());

describe('readiness: required dependencies (each one down makes the API not ready)', () => {
  it('is ready when everything answers, listing all four checks', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: true, status: 200 });
    const result = await health.readiness({ ...up, aiService: ai() });
    expect(result).toMatchObject({ ready: true, status: 'ready', degraded: [] });
    expect(result.checks.map((c) => c.name).sort()).toEqual(['ai-service', 'mongodb', 'queue', 'redis']);
  });
  it.each([
    ['mongodb', { mongoose: mongoDown }],
    ['redis', { redis: refused }],
    ['queue', { queue: refused }],
  ])('%s down -> not ready, and only that check fails', async (name, over) => {
    const result = await health.readiness({ ...up, ...over });
    expect(result.ready).toBe(false);
    expect(result.status).toBe('degraded');
    expect(result.checks.filter((c) => !c.ok).map((c) => c.name)).toEqual([name]);
  });
  it('the queue connection can be down while the cache connection is up (separate checks)', async () => {
    const result = await health.readiness({ ...up, queue: refused });
    expect(result.checks.find((c) => c.name === 'redis').ok).toBe(true);
    expect(result.checks.find((c) => c.name === 'queue')).toMatchObject({ ok: false, error: 'ECONNREFUSED' });
  });
});

describe('readiness: the AI service is optional (down means degraded, never not ready)', () => {
  it('unreachable AI service: still ready, listed under degraded', async () => {
    const result = await health.checkAiService({ aiService: ai() }, { fetchImpl: async () => { throw new Error('ECONNREFUSED'); } }).then(() => null, (e) => e.message);
    expect(result).toBe('ECONNREFUSED');
    health.resetAiProbe();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
    const overall = await health.readiness({ ...up, aiService: ai() });
    expect(overall.ready).toBe(true);
    expect(overall.status).toBe('ready');
    expect(overall.degraded).toEqual(['ai-service']);
    expect(overall.checks.find((c) => c.name === 'ai-service')).toMatchObject({ ok: false, required: false });
  });
  it('an open circuit breaker counts as degraded without probing', async () => {
    const result = await health.readiness({ ...up, aiService: ai('open') });
    expect(result).toMatchObject({ ready: true, degraded: ['ai-service'] });
  });
  it('a healthy answer is cached so probes do not become traffic', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls += 1; return { ok: true, status: 200 }; };
    let t = 1000;
    const now = () => t;
    await health.checkAiService({ aiService: ai() }, { fetchImpl, now });
    await health.checkAiService({ aiService: ai() }, { fetchImpl, now });
    t += 6000;
    await health.checkAiService({ aiService: ai() }, { fetchImpl, now });
    expect(calls).toBe(2);
  });
  // Audit round 1, m4: mutants in the probe's branches survived the tests above (breaker, cache key, TTL edge, non-2xx).
  it('an open circuit breaker is reported as such and the service is never called', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    await expect(health.checkAiService({ aiService: ai('open') }, { fetchImpl })).rejects.toThrow('circuit breaker open');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('a closed breaker does not stop the probe', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    await expect(health.checkAiService({ aiService: ai('closed') }, { fetchImpl })).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('a non-2xx answer is a failure that names the status, and a 2xx one is not', async () => {
    await expect(health.checkAiService({ aiService: ai() }, { fetchImpl: async () => ({ ok: false, status: 503 }) })).rejects.toThrow('status 503');
    health.resetAiProbe();
    await expect(health.checkAiService({ aiService: ai() }, { fetchImpl: async () => ({ ok: true, status: 200 }) })).resolves.toBeUndefined();
  });
  it('a failure is cached too, with the same message, until the TTL passes', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: false, status: 500 }));
    const now = () => 1000;
    await expect(health.checkAiService({ aiService: ai() }, { fetchImpl, now })).rejects.toThrow('status 500');
    await expect(health.checkAiService({ aiService: ai() }, { fetchImpl, now })).rejects.toThrow('status 500');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  it('the cache is for one URL only: another service URL is probed at once', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    const now = () => 1000;
    await health.checkAiService({ aiService: ai() }, { fetchImpl, now });
    await health.checkAiService({ aiService: { ...ai(), url: 'http://other.invalid:9' } }, { fetchImpl, now });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][0]).toBe('http://other.invalid:9/health');
  });
  it('the cache lasts strictly less than the TTL: at exactly 5000 ms the service is probed again', async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200 }));
    let t = 1000;
    const now = () => t;
    await health.checkAiService({ aiService: ai() }, { fetchImpl, now });
    t = 1000 + 4999;
    await health.checkAiService({ aiService: ai() }, { fetchImpl, now });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    t = 1000 + 5000;
    await health.checkAiService({ aiService: ai() }, { fetchImpl, now });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
  it('no AI service configured: no ai-service check at all', async () => {
    const result = await health.readiness({ mongoose: mongoUp, redis: pong, queue: pong, aiService: null });
    expect(result.checks.map((c) => c.name).sort()).toEqual(['mongodb', 'queue', 'redis']);
  });
});

describe('liveness is separate from readiness', () => {
  it('/health answers 200 and touches no dependency even when every dependency is down', async () => {
    const app = express();
    app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));
    app.get('/ready', async (req, res) => {
      const { ready, status, checks } = await health.readiness({ mongoose: mongoDown, redis: refused, queue: refused, aiService: null });
      res.status(ready ? 200 : 503).json({ status, checks });
    });
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      expect((await fetch(`${base}/health`)).status).toBe(200);
      const ready = await fetch(`${base}/ready`);
      expect(ready.status).toBe(503);
      expect((await ready.json()).checks.every((c) => !c.ok)).toBe(true);
    } finally {
      server.close();
    }
  });
});
