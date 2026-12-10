import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

// Task 9: a REAL misbehaving AI service (a local HTTP server that is slow, answers 5xx, sends malformed JSON, drops the
// connection, or is not there at all) behind the product's entry point (aiClient.complete). Each fault must end the same
// way for the caller: a valid answer from the JavaScript chain, within a bound, with the degradation counted by reason.
// Providers (Groq) are a stubbed fetch; only calls to the AI service reach the real socket.
const require = createRequire(import.meta.url);
process.env.MONGODB_URI ||= 'mongodb://chaos.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'x';
process.env.JWT_REFRESH_SECRET ||= 'x';
const env = require('../src/config/env');
const aiClient = require('../src/ai/client/aiClient');
const { getClient } = require('../src/ai/serviceClient');
const { registry } = require('../src/lib/metrics');

const VALID = { questions: [{ question: 'Q1', rationale: 'R1' }] };
const MESSAGES = [{ role: 'system', content: 's' }, { role: 'user', content: 'Role: backend engineer.' }];
const call = () => aiClient.complete({ promptVersion: 'interviewGenerator.v1', messages: MESSAGES });
const chatOk = { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(VALID) }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), text: async () => '' };

let server;
let behaviour; // what the fake service does with the next request
let hits;
let saved;
let realFetch;

const degraded = async (reason) => {
  const m = (await registry.getMetricsAsJSON()).find((x) => x.name === 'ai_service_degraded_total');
  return (m?.values || []).filter((v) => !reason || v.labels.reason === reason).reduce((n, v) => n + v.value, 0);
};

beforeEach(async () => {
  hits = 0;
  behaviour = () => {};
  server = http.createServer((req, res) => { hits += 1; req.resume(); req.on('end', () => behaviour(req, res)); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  saved = { ai: { provider: env.ai.provider, fallback: env.ai.fallbackProviders, key: env.ai.groq.apiKey }, svc: { ...env.aiService, flags: { ...env.aiService.flags } } };
  Object.assign(env.ai, { provider: 'groq', fallbackProviders: [] });
  env.ai.groq.apiKey = 'gsk_chaos';
  Object.assign(env.aiService, { url: `http://127.0.0.1:${server.address().port}`, secret: 'chaos-test-secret-0123456789abcdef', timeoutMs: 300, flags: { ...env.aiService.flags, llm: true } });
  aiClient.resetBreakers();
  aiClient.resetStats();
  const breaker = getClient().breaker;
  breaker.recordSuccess();
  breaker.threshold = 3;
  realFetch = globalThis.fetch;
  globalThis.fetch = vi.fn(async (url, init) => (String(url).startsWith(env.aiService.url) ? realFetch(url, init) : chatOk));
});
afterEach(async () => {
  Object.assign(env.ai, { provider: saved.ai.provider, fallbackProviders: saved.ai.fallback });
  env.ai.groq.apiKey = saved.ai.key;
  Object.assign(env.aiService, saved.svc);
  globalThis.fetch = realFetch;
  aiClient.resetBreakers();
  await new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
});

const providerCalls = () => globalThis.fetch.mock.calls.filter(([u]) => !String(u).startsWith(env.aiService.url)).length;

describe('AI service faults: the caller still gets a valid answer from the JavaScript chain', () => {
  it('5xx: answered locally and counted as degraded', async () => {
    behaviour = (req, res) => { res.writeHead(500); res.end('{}'); };
    const before = await degraded();
    expect(await call()).toEqual(VALID);
    expect(hits).toBe(1);
    expect(providerCalls()).toBe(1);
    expect(await degraded()).toBeGreaterThan(before);
  });

  it('malformed JSON in a 200: answered locally, counted bad_response', async () => {
    behaviour = (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok": tru'); };
    const before = await degraded('bad_response');
    expect(await call()).toEqual(VALID);
    expect(providerCalls()).toBe(1);
    expect(await degraded('bad_response')).toBeGreaterThan(before);
  });

  it('valid JSON that breaks the response contract: answered locally, counted bad_response', async () => {
    behaviour = (req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, content: 'not an object with provider fields' })); };
    const before = await degraded('bad_response');
    expect(await call()).toEqual(VALID);
    expect(await degraded('bad_response')).toBeGreaterThan(before);
  });

  it('a slow service that still answers inside the llm bound is served by the service, not abandoned', async () => {
    behaviour = (req, res) => setTimeout(() => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, content: VALID, provider: 'groq', model: 'm', tokensIn: 1, tokensOut: 1, attempts: 1, latencyMs: 1, tried: [{ provider: 'groq', outcome: 'served' }] }));
    }, 600); // slower than AI_SERVICE_TIMEOUT_MS (300) on purpose: llm.complete sets its own, longer bound
    expect(await call()).toEqual(VALID);
    expect(providerCalls()).toBe(0);
  });

  // C1: the request deadline. Before it, a service that accepted the connection and never answered was waited on for
  // AI_TIMEOUT_MS x (real providers) + 15 s (135 s by default). Now no single-shot call waits past AI_SERVICE_DEADLINE_MS.
  it('a service that hangs without answering is cut at the deadline and answered locally', async () => {
    env.aiService.deadlineMs = 400;
    behaviour = () => {}; // accepts the request, never answers
    const before = await degraded('timeout');
    const started = Date.now();
    expect(await call()).toEqual(VALID);
    expect(Date.now() - started).toBeLessThan(3000);
    expect(await degraded('timeout')).toBeGreaterThan(before);
    expect(providerCalls()).toBe(1);
  });

  it('sends the deadline to the service in X-Deadline-Ms, capped by the configured deadline', async () => {
    env.aiService.deadlineMs = 5000;
    let seen;
    behaviour = (req, res) => {
      seen = req.headers['x-deadline-ms'];
      res.writeHead(500);
      res.end('{}');
    };
    await call();
    expect(Number(seen)).toBe(5000); // llm.complete asks for far longer; the deadline wins
  });

  it('connection dropped mid-request: answered locally, counted unreachable', async () => {
    behaviour = (req) => req.socket.destroy();
    const before = await degraded('unreachable');
    expect(await call()).toEqual(VALID);
    expect(await degraded('unreachable')).toBeGreaterThan(before);
  });

  it('service down (nothing listening): answered locally, counted unreachable', async () => {
    await new Promise((r) => { server.closeAllConnections?.(); server.close(r); });
    server = http.createServer(); // keep afterEach happy
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const before = await degraded('unreachable');
    expect(await call()).toEqual(VALID);
    expect(await degraded('unreachable')).toBeGreaterThan(before);
  });

  it('repeated failures open the breaker: later calls skip the service entirely and are still answered', async () => {
    behaviour = (req, res) => { res.writeHead(500); res.end('{}'); };
    for (let i = 0; i < 3; i++) expect(await call()).toEqual(VALID);
    const hitsAtOpen = hits;
    for (let i = 0; i < 3; i++) expect(await call()).toEqual(VALID);
    expect(hits).toBe(hitsAtOpen); // breaker open: no request reached the service
    expect(await degraded('breaker_open')).toBeGreaterThan(0);
  });

  it('recovers: once the service answers again (after the cooldown) it serves again', async () => {
    behaviour = (req, res) => { res.writeHead(500); res.end('{}'); };
    for (let i = 0; i < 3; i++) await call();
    const breaker = getClient().breaker;
    breaker.now = () => Date.now() + 60_000; // past the cooldown, without sleeping
    behaviour = (req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, content: VALID, provider: 'groq', model: 'm', tokensIn: 1, tokensOut: 1, attempts: 1, latencyMs: 1, tried: [{ provider: 'groq', outcome: 'served' }] }));
    };
    const providerBefore = providerCalls();
    expect(await call()).toEqual(VALID);
    expect(providerCalls()).toBe(providerBefore); // served by the service: Node made no provider call
    breaker.now = () => Date.now();
  });
});
