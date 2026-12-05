import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
process.env.MONGODB_URI ||= 'mongodb://client.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'x';
process.env.JWT_REFRESH_SECRET ||= 'x';
const { createServiceClient, AiServiceError } = require('../src/ai/serviceClient');
const { CircuitBreaker } = require('../src/ai/client/circuitBreaker');
const metrics = require('../src/lib/metrics');

const SECRET = 'unit-test-secret';
const MARKER = 'SECRET-RESUME-TEXT-9c1d';
const config = (over = {}) => ({ url: 'http://ai.test', secret: SECRET, timeoutMs: 200, breakerThreshold: 2, breakerCooldownMs: 1000, flags: {}, ...over });
const payload = { resumeSkills: [MARKER], jobSkills: [MARKER, 'Go'] };
const good = { matchedSkills: [MARKER], gapSkills: ['Go'] };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const silentLog = () => ({ lines: [], warn(m, meta) { this.lines.push(JSON.stringify({ m, ...meta })); }, error() {}, info() {}, debug() {} });
const metricValue = async (name, labels) => {
  const m = (await metrics.registry.getMetricsAsJSON()).find((x) => x.name === name);
  return (m?.values || []).filter((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val)).reduce((n, v) => n + v.value, 0);
};

describe('AI service client', () => {
  let log;
  beforeEach(() => { log = silentLog(); });

  it('signs the call exactly as the service verifies it, forwards the request id, and returns the validated body', async () => {
    let seen;
    const fetchImpl = vi.fn(async (url, init) => { seen = { url, init }; return json(200, good); });
    const c = createServiceClient({ config: config(), fetchImpl, log });
    expect(await c.invoke('match.skills', payload, { requestId: 'req-1' })).toEqual(good);
    expect(seen.url).toBe('http://ai.test/v1/match/skills');
    expect(seen.init.headers['X-Request-Id']).toBe('req-1');
    const [v, ts, mac] = seen.init.headers['X-Service-Auth'].split('.');
    expect(v).toBe('v1');
    const digest = crypto.createHash('sha256').update(seen.init.body).digest('hex');
    expect(mac).toBe(crypto.createHmac('sha256', SECRET).update(`${ts}.POST./v1/match/skills.${digest}`).digest('hex'));
  });

  it('is not used when the URL or secret is missing', async () => {
    const c = createServiceClient({ config: config({ url: '' }), fetchImpl: vi.fn(), log });
    await expect(c.invoke('match.skills', payload)).rejects.toMatchObject({ reason: 'not_configured' });
  });

  it('refuses to send a request that breaks the contract (our bug, not an outage)', async () => {
    const fetchImpl = vi.fn();
    const c = createServiceClient({ config: config(), fetchImpl, log });
    await expect(c.invoke('match.skills', { resumeSkills: 'x', jobSkills: [] })).rejects.toMatchObject({ reason: 'invalid_request' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(c.breaker.snapshot().consecutiveFailures).toBe(0);
  });

  it('falls back when the service is unreachable, and counts it', async () => {
    const before = await metricValue('ai_service_degraded_total', { capability: 'match.skills', reason: 'unreachable', mode: 'fallback' });
    const c = createServiceClient({ config: config(), fetchImpl: async () => { throw new TypeError('fetch failed'); }, log });
    const out = await c.run('match.skills', { enabled: true, payload, requestId: 'r', fallback: async () => 'js' });
    expect(out).toEqual({ source: 'fallback', result: 'js' });
    expect(await metricValue('ai_service_degraded_total', { capability: 'match.skills', reason: 'unreachable', mode: 'fallback' })).toBe(before + 1);
  });

  it('falls back when the service answers 5xx or breaks the contract', async () => {
    for (const res of [() => json(503, { error: {} }), () => json(200, { matchedSkills: 'nope' }), () => new Response('<html>', { status: 200 })]) {
      const c = createServiceClient({ config: config(), fetchImpl: async () => res(), log });
      expect((await c.run('match.skills', { enabled: true, payload, fallback: async () => 'js' })).source).toBe('fallback');
    }
  });

  it('a wrong secret (401) is an outage of the capability and falls back', async () => {
    const c = createServiceClient({ config: config(), fetchImpl: async () => json(401, { error: { code: 'unauthorized', message: 'x' } }), log });
    const out = await c.run('match.skills', { enabled: true, payload, fallback: async () => 'js' });
    expect(out.source).toBe('fallback');
    expect(c.breaker.snapshot().consecutiveFailures).toBe(1);
  });

  it('a refusal of this input (422) is not an outage: the breaker stays closed', async () => {
    const c = createServiceClient({ config: config(), fetchImpl: async () => json(422, { error: { code: 'validation_failed', message: 'x' } }), log });
    await expect(c.invoke('match.skills', payload)).rejects.toMatchObject({ reason: 'rejected', status: 422 });
    expect(c.breaker.snapshot()).toEqual({ state: 'closed', consecutiveFailures: 0 });
  });

  it('falls back when the service is slow (timeout) against a real HTTP server', async () => {
    const server = http.createServer(() => {}); // accepts the connection and never answers
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
      const c = createServiceClient({ config: config({ url: `http://127.0.0.1:${server.address().port}`, timeoutMs: 100 }), log });
      const started = Date.now();
      const out = await c.run('match.skills', { enabled: true, payload, fallback: async () => 'js' });
      expect(out.source).toBe('fallback');
      expect(Date.now() - started).toBeLessThan(1500);
      await expect(c.invoke('match.skills', payload)).rejects.toMatchObject({ reason: 'timeout' });
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
  });

  it('falls back when nothing is listening (service down) against a real port', async () => {
    const probe = http.createServer();
    await new Promise((r) => probe.listen(0, '127.0.0.1', r));
    const port = probe.address().port;
    await new Promise((r) => probe.close(r)); // the port is now closed
    const c = createServiceClient({ config: config({ url: `http://127.0.0.1:${port}` }), log });
    expect((await c.run('match.skills', { enabled: true, payload, fallback: async () => 'js' })).source).toBe('fallback');
  });

  it('the breaker opens after repeated failures, fails fast, and recovers when a trial succeeds', async () => {
    let now = 0;
    let healthy = false;
    const fetchImpl = vi.fn(async () => (healthy ? json(200, good) : json(503, {})));
    const breaker = new CircuitBreaker({ threshold: 2, cooldownMs: 1000, now: () => now });
    const c = createServiceClient({ config: config(), fetchImpl, breaker, log, now: () => now });
    const run = () => c.run('match.skills', { enabled: true, payload, fallback: async () => 'js' });
    await run();
    await run();
    expect(breaker.snapshot().state).toBe('open');
    const calls = fetchImpl.mock.calls.length;
    expect((await run()).source).toBe('fallback');
    expect(fetchImpl.mock.calls.length).toBe(calls); // failed fast: the service was not called
    now = 1000;
    healthy = true;
    expect((await run()).source).toBe('service');
    expect(breaker.snapshot().state).toBe('closed');
  });

  it('a capability with no fallback answers 503 AI_SERVICE_UNAVAILABLE', async () => {
    const c = createServiceClient({ config: config(), fetchImpl: async () => { throw new TypeError('fetch failed'); }, log });
    await expect(c.run('match.skills', { enabled: true, payload })).rejects.toMatchObject({ statusCode: 503, code: 'AI_SERVICE_UNAVAILABLE' });
  });

  it('with the flag off the service is never called', async () => {
    const fetchImpl = vi.fn();
    const c = createServiceClient({ config: config(), fetchImpl, log });
    expect(await c.run('match.skills', { enabled: false, payload, fallback: async () => 'js' })).toEqual({ source: 'local', result: 'js' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('never puts request text in a log line, a thrown message or a metric label', async () => {
    const errors = [];
    for (const fetchImpl of [async () => { throw new TypeError(`fetch failed ${MARKER}`); }, async () => json(200, { matchedSkills: [1], gapSkills: [MARKER] }), async () => json(503, {})]) {
      const c = createServiceClient({ config: config(), fetchImpl, log });
      await c.run('match.skills', { enabled: true, payload, fallback: async () => 'js' });
      try { await c.invoke('match.skills', payload); } catch (e) { errors.push(e.message); }
    }
    expect(log.lines.length).toBeGreaterThan(0);
    expect(log.lines.join('\n')).not.toContain(MARKER);
    expect(errors.join('\n')).not.toContain(MARKER);
    expect(await metrics.registry.metrics()).not.toContain(MARKER);
  });

  it('a request that breaks the contract degrades to the fallback instead of failing the feature', async () => {
    const fetchImpl = vi.fn();
    const c = createServiceClient({ config: config(), fetchImpl, log });
    const out = await c.run('match.skills', { enabled: true, payload: { resumeSkills: 'not an array', jobSkills: [] }, fallback: async () => 'js' });
    expect(out).toEqual({ source: 'fallback', result: 'js' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(log.lines.join('\n')).toContain('invalid_request');
  });

  it('a payload over the size cap is never sent and is served locally', async () => {
    const fetchImpl = vi.fn();
    const c = createServiceClient({ config: config({ maxPayloadBytes: 50 }), fetchImpl, log });
    const out = await c.run('match.skills', { enabled: true, payload, fallback: async () => 'js' });
    expect(out.source).toBe('fallback');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(c.breaker.snapshot().consecutiveFailures).toBe(0); // our own cap is not an outage
  });

  it('a response that fails the caller\'s consistency check falls back and counts against the breaker', async () => {
    const c = createServiceClient({ config: config(), fetchImpl: async () => json(200, good), log });
    const out = await c.run('match.skills', { enabled: true, payload, fallback: async () => 'js', check: () => { throw new AiServiceError('bad_response', 'wrong set'); } });
    expect(out.source).toBe('fallback');
    expect(c.breaker.snapshot().consecutiveFailures).toBe(1);
  });

  it('forwards the request id of the current request, and only when it is a plain token', async () => {
    const { runWithRequestId } = require('../src/lib/requestContext');
    const seen = [];
    const fetchImpl = async (_url, init) => { seen.push(init.headers['X-Request-Id']); return json(200, good); };
    const c = createServiceClient({ config: config(), fetchImpl, log });
    await runWithRequestId('req-from-als-1', () => c.invoke('match.skills', payload));
    await runWithRequestId('bad id\nwith newline', () => c.invoke('match.skills', payload));
    expect(seen).toEqual(['req-from-als-1', undefined]);
  });

  it('AiServiceError carries a reason', () => {
    expect(new AiServiceError('timeout', 'x').reason).toBe('timeout');
  });
});
