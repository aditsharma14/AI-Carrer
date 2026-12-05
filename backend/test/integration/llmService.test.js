import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';

// ADR 0013, group 2a: chat completions through the Python service's provider chain. A tiny fake "Groq" runs on loopback (no real
// provider is reachable from the integration suite). The SERVICE process was started with its own key for it, Node with a different
// one, so the Authorization header the fake sees says WHICH process called it. Like the retrieval block, the suite runs three ways:
//   AI_SERVICE_EXPECT=off       flag off: Node calls the provider itself
//   AI_SERVICE_EXPECT=service   flag on, service up: the service calls the provider with ITS key, Node never does
//   AI_SERVICE_EXPECT=fallback  flag on, service down: Node calls the provider itself, counted as degraded
const require = createRequire(import.meta.url);
const env = require('../../src/config/env');
const aiClient = require('../../src/ai/client/aiClient');

const expected = process.env.AI_SERVICE_EXPECT || 'off';
const PORT = Number(process.env.FAKE_GROQ_PORT || 5998);
const NODE_KEY = 'node-side-groq-key';
const SERVICE_KEY = 'service-side-groq-key'; // what CI starts the service with
const VALID = { questions: [{ question: 'Describe an outage you debugged.', rationale: 'Operational maturity.' }] };
const MESSAGES = [
  { role: 'system', content: 'You write interview questions.' },
  { role: 'user', content: 'Role: backend engineer.' },
];

describe('AI service provider chain (ADR 0013, group 2a)', () => {
  let server;
  let seen; // [{ auth, userText }]
  let mode; // 'ok' | 'fail'
  const saved = {};

  const counter = async (name, labels) => {
    const metric = (await require('../../src/lib/metrics').registry.getMetricsAsJSON()).find((m) => m.name === name);
    return (metric?.values || []).filter((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val)).reduce((n, v) => n + v.value, 0);
  };

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        const body = raw ? JSON.parse(raw) : {};
        seen.push({ auth: req.headers.authorization, userText: body.messages?.at(-1)?.content });
        if (mode === 'fail') {
          res.writeHead(500, { 'Content-Type': 'application/json' }).end('{"error":"down"}');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(VALID) }, finish_reason: 'stop' }], usage: { prompt_tokens: 9, completion_tokens: 6 } }));
      });
    });
    await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
    Object.assign(saved, { provider: env.ai.provider, fallback: env.ai.fallbackProviders, key: env.ai.groq.apiKey, baseUrl: env.ai.groq.baseUrl });
    Object.assign(env.ai, { provider: 'groq', fallbackProviders: ['stub'] }); // the stub is the last resort
    env.ai.groq.apiKey = NODE_KEY;
    env.ai.groq.baseUrl = `http://127.0.0.1:${PORT}/v1`;
  });
  afterAll(async () => {
    Object.assign(env.ai, { provider: saved.provider, fallbackProviders: saved.fallback });
    env.ai.groq.apiKey = saved.key;
    env.ai.groq.baseUrl = saved.baseUrl;
    await new Promise((resolve) => server.close(resolve));
    aiClient.resetBreakers();
  });
  beforeEach(() => {
    seen = [];
    mode = 'ok';
    aiClient.resetBreakers();
  });

  const call = (usage) => aiClient.complete({ promptVersion: 'interviewGenerator.v1', messages: MESSAGES, mock: async () => ({ questions: [] }), usage });

  it('is configured the way this CI pass says it is', () => {
    expect(env.aiService.flags.llm).toBe(expected !== 'off');
  });

  it('a completion is served by the process this pass expects, with that process\'s own key', async () => {
    const calls = () => counter('ai_service_calls_total', { capability: 'llm.complete', outcome: 'success' });
    const degraded = () => counter('ai_service_degraded_total', { capability: 'llm.complete', mode: 'fallback' });
    const [callsBefore, degradedBefore] = [await calls(), await degraded()];

    const usage = {};
    expect(await call(usage)).toEqual(VALID);
    expect(usage.provider).toBe('groq');
    expect(seen).toHaveLength(1);
    expect(seen[0].userText).toBe('Role: backend engineer.');

    if (expected === 'service') {
      expect(seen[0].auth).toBe(`Bearer ${SERVICE_KEY}`); // the service called the provider; Node's key never left Node
      expect(await calls()).toBe(callsBefore + 1);
      expect(await degraded()).toBe(degradedBefore);
    } else {
      expect(seen[0].auth).toBe(`Bearer ${NODE_KEY}`);
      expect(await calls()).toBe(callsBefore);
      expect(await degraded()).toBe(degradedBefore + (expected === 'fallback' ? 1 : 0));
    }
  });

  it('a failing provider ends at the stub in every mode, and nobody asks the provider twice', async () => {
    mode = 'fail';
    const exhaustedBefore = await counter('ai_service_degraded_total', { capability: 'llm.complete', reason: 'providers_exhausted' });
    const usage = {};
    expect(await call(usage)).toEqual({ questions: [] }); // the stub mock answered
    expect(usage.provider).toBe('stub');
    expect(seen).toHaveLength(1); // exactly one attempt in total, whichever process made it
    if (expected === 'service') {
      expect(seen[0].auth).toBe(`Bearer ${SERVICE_KEY}`);
      expect(await counter('ai_service_degraded_total', { capability: 'llm.complete', reason: 'providers_exhausted' })).toBe(exhaustedBefore + 1);
    } else {
      expect(seen[0].auth).toBe(`Bearer ${NODE_KEY}`);
    }
  });
});
