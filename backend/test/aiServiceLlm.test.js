import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

// AI_SERVICE_LLM (ADR 0013, group 2a): Node hands the leading real providers of the chain to the Python service and finishes the
// rest itself. The service and the providers are scripted through a stubbed fetch; time is a fake clock injected into the breaker.
const require = createRequire(import.meta.url);
process.env.MONGODB_URI ||= 'mongodb://llm.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'x';
process.env.JWT_REFRESH_SECRET ||= 'x';
const env = require('../src/config/env');
const aiClient = require('../src/ai/client/aiClient');
const { getClient } = require('../src/ai/serviceClient');
const { COMPLETION_PROVIDERS } = require('../src/ai/client/providers');
const { AiProviderError } = require('../src/ai/client/providers/errors');
const { registry: register } = require('../src/lib/metrics');

const SERVICE = 'http://ai-service.test';
const GROQ_KEY = 'gsk_test_key_that_must_never_be_sent_to_the_service';
const VALID = { questions: [{ question: 'Q1', rationale: 'R1' }] };
const MESSAGES = [
  { role: 'system', content: 'You write interview questions.' },
  { role: 'user', content: 'Role: backend engineer.' },
];
const call = (over = {}) => aiClient.complete({ promptVersion: 'interviewGenerator.v1', messages: MESSAGES, ...over });

const served = (provider, content = VALID, over = {}) => ({
  ok: true, content, provider, model: 'm', tokensIn: 10, tokensOut: 4, attempts: 1, latencyMs: 5, tried: [{ provider, outcome: 'served' }], ...over,
});
const exhausted = (tried, code = 'http_error') => ({
  ok: false, error: { code, provider: tried.at(-1), message: 'The provider answered with an error status.' }, terminal: false, tried: tried.map((provider) => ({ provider, outcome: code })),
});
const chatOk = (content) => ({ status: 200, body: { choices: [{ message: { content: JSON.stringify(content) }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2 } } });

let saved;
let requests;
let routes; // url prefix -> array of responses, consumed in order
const fakeClock = { t: 1_000_000 };

beforeEach(() => {
  saved = {
    ai: { cap: env.ai.maxAttemptsPerProvider, provider: env.ai.provider, fallbackProviders: env.ai.fallbackProviders, groqKey: env.ai.groq.apiKey, hfToken: env.ai.huggingface.token },
    svc: { ...env.aiService, flags: { ...env.aiService.flags } },
    registry: { ...COMPLETION_PROVIDERS },
    fetch: globalThis.fetch,
  };
  Object.assign(env.ai, { provider: 'groq', fallbackProviders: ['huggingface'] });
  env.ai.groq.apiKey = GROQ_KEY;
  env.ai.huggingface.token = 'hf_test_token';
  Object.assign(env.aiService, { url: SERVICE, secret: 'unit-test-secret-0123456789abcdef', flags: { ...env.aiService.flags, llm: true } });
  aiClient.resetBreakers();
  aiClient.resetStats();
  fakeClock.t = 1_000_000;
  const breaker = getClient().breaker;
  breaker.now = () => fakeClock.t; // a fake clock: no test sleeps
  breaker.recordSuccess();
  breaker.threshold = 3;
  breaker.cooldownMs = 15000;
  requests = [];
  routes = {};
  globalThis.fetch = vi.fn(async (url, init) => {
    requests.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    const key = Object.keys(routes).find((prefix) => url.startsWith(prefix));
    const next = key && routes[key].shift();
    if (!next) throw new Error(`no scripted response for ${url}`);
    if (next.throw) throw Object.assign(new Error(next.throw), { name: next.throw === 'timeout' ? 'TimeoutError' : 'TypeError', cause: { code: 'ECONNREFUSED' } });
    return { ok: next.status < 400, status: next.status ?? 200, json: async () => next.body, text: async () => 'body that quotes the prompt' };
  });
});
afterEach(() => {
  Object.assign(env.ai, { provider: saved.ai.provider, fallbackProviders: saved.ai.fallbackProviders, maxAttemptsPerProvider: saved.ai.cap });
  env.ai.groq.apiKey = saved.ai.groqKey;
  env.ai.huggingface.token = saved.ai.hfToken;
  Object.assign(env.aiService, saved.svc);
  Object.assign(COMPLETION_PROVIDERS, saved.registry);
  globalThis.fetch = saved.fetch;
  aiClient.resetBreakers();
});

const service = (...responses) => (routes[`${SERVICE}/v1/llm/complete`] = responses);
const groq = (...responses) => (routes[env.ai.groq.baseUrl] = responses);
const hf = (...responses) => (routes[env.ai.huggingface.baseUrl] = responses);
const serviceCalls = () => requests.filter((r) => new URL(r.url).origin === SERVICE);
const providerCalls = () => requests.filter((r) => new URL(r.url).origin !== SERVICE).map((r) => r.url);
const counter = async (name, labels) => {
  const metric = (await register.getMetricsAsJSON()).find((m) => m.name === name);
  return (metric?.values || []).filter((v) => Object.entries(labels).every(([k, val]) => v.labels[k] === val)).reduce((n, v) => n + v.value, 0);
};

describe('AI_SERVICE_LLM: the service serves the chain', () => {
  it('flag off: the service is never called and the JavaScript chain serves', async () => {
    env.aiService.flags.llm = false;
    groq(chatOk(VALID));
    expect(await call()).toEqual(VALID);
    expect(serviceCalls()).toHaveLength(0);
    expect(providerCalls()).toHaveLength(1);
  });

  it('flag on: one signed call to the service, no provider call from Node, the Zod-validated answer comes back', async () => {
    service({ status: 200, body: served('groq') });
    const usage = {};
    expect(await call({ usage })).toEqual(VALID);
    expect(providerCalls()).toEqual([]);
    const sent = serviceCalls()[0];
    expect(sent.init.headers['X-Service-Auth']).toMatch(/^v1\.\d+\.[0-9a-f]{64}$/);
    expect(sent.body.chain).toEqual(['groq', 'huggingface']);
    expect(sent.body.structured).toBe(true);
    expect(sent.body.schema.properties.questions).toBeTruthy();
    expect(usage).toMatchObject({ provider: 'groq', tokensIn: 10, tokensOut: 4 });
    expect(aiClient.getStats()).toMatchObject({ calls: 1, fallbacks: 0, tokensIn: 10 });
  });

  it('never sends a provider key to the service', async () => {
    service({ status: 200, body: served('groq') });
    await call();
    const raw = JSON.stringify(serviceCalls()[0]);
    expect(raw).not.toContain(GROQ_KEY);
    expect(raw).not.toContain('hf_test_token');
    expect(raw).not.toMatch(/api.?key|authorization|bearer/i);
  });

  it('a fallback inside the service is counted as a fallback', async () => {
    service({ status: 200, body: served('huggingface', VALID, { tried: [{ provider: 'groq', outcome: 'timeout' }, { provider: 'huggingface', outcome: 'served' }] }) });
    expect(await call()).toEqual(VALID);
    expect(aiClient.getStats().fallbacks).toBe(1);
  });

  it('the agent envelope comes through: a tool call has no reply to validate', async () => {
    service({ status: 200, body: served('groq', { reply: null, toolCall: { name: 'search_jobs', args: { query: 'x' } } }) });
    const out = await call({ promptVersion: 'mockInterviewAgent.v2', agent: true, tools: [{ name: 'search_jobs', description: 'd', parameters: { type: 'object', properties: {} } }] });
    expect(out).toEqual({ reply: null, toolCall: { name: 'search_jobs', args: { query: 'x' } } });
    expect(serviceCalls()[0].body).toMatchObject({ agent: true, tools: [{ name: 'search_jobs' }] });
  });
});

describe('the JavaScript chain finishes what the service cannot', () => {
  it('providers exhausted in the service: Node continues WITHOUT the providers the service already tried', async () => {
    service({ status: 200, body: exhausted(['groq']) });
    hf(chatOk(VALID));
    expect(await call()).toEqual(VALID);
    expect(providerCalls()).toEqual([`${env.ai.huggingface.baseUrl}/chat/completions`]); // groq is not asked a second time
    expect(await counter('ai_service_degraded_total', { capability: 'llm.complete', reason: 'providers_exhausted' })).toBeGreaterThan(0);
  });

  it('the stub is the last resort: the service tried the real provider, Node serves from the stub mock', async () => {
    env.ai.fallbackProviders = ['stub'];
    service({ status: 200, body: exhausted(['groq']) });
    const mock = vi.fn(async () => VALID);
    expect(await call({ mock })).toEqual(VALID);
    expect(mock).toHaveBeenCalledTimes(1);
    expect(providerCalls()).toEqual([]);
    expect(serviceCalls()[0].body.chain).toEqual(['groq']); // the stub is never sent
  });

  it('a chain that starts with the stub never leaves Node', async () => {
    env.ai.provider = 'stub';
    env.ai.fallbackProviders = ['groq'];
    expect(await call({ mock: async () => VALID })).toEqual(VALID);
    expect(requests).toHaveLength(0);
  });

  it('every provider failing everywhere ends in the last provider error, not a hang or a crash', async () => {
    service({ status: 200, body: exhausted(['groq', 'huggingface']) });
    await expect(call()).rejects.toMatchObject({ name: 'AiProviderError', code: 'http_error' });
    expect(providerCalls()).toEqual([]); // nothing left that the service had not tried
  });

  it('a terminal error (a malformed prompt) is rethrown and no other provider is asked', async () => {
    service({ status: 200, body: { ok: false, terminal: true, error: { code: 'bad_prompt', message: 'The prompt must contain a user message before any assistant turn.' }, tried: [] } });
    await expect(call()).rejects.toBeInstanceOf(AiProviderError);
    expect(providerCalls()).toEqual([]);
  });

  it('a service answer that passes JSON Schema but fails Zod is unusable output: continue without that provider', async () => {
    service({ status: 200, body: served('groq', { questions: [{ question: 'Q1' }] }) }); // rationale missing
    hf(chatOk(VALID));
    expect(await call()).toEqual(VALID);
    expect(providerCalls()).toEqual([`${env.ai.huggingface.baseUrl}/chat/completions`]);
  });

  it.each([
    ['unreachable', { throw: 'down' }],
    ['a 500', { status: 500, body: {} }],
    ['a timeout', { throw: 'timeout' }],
    ['a 401 (wrong secret)', { status: 401, body: {} }],
    ['a body that breaks the contract', { status: 200, body: { nope: true } }],
  ])('service %s: the whole JavaScript chain runs, from the first provider', async (_name, response) => {
    service(response);
    groq(chatOk(VALID));
    expect(await call()).toEqual(VALID);
    expect(providerCalls()).toEqual([`${env.ai.groq.baseUrl}/chat/completions`]);
  });

  it('a request that breaks the contract (too many messages) degrades to the JavaScript chain', async () => {
    groq(chatOk(VALID));
    const messages = [{ role: 'system', content: 's' }, ...Array.from({ length: 300 }, () => ({ role: 'user', content: 'u' }))];
    expect(await call({ messages })).toEqual(VALID);
    expect(serviceCalls()).toHaveLength(0);
    expect(providerCalls()).toHaveLength(1);
  });

  it('the service client breaker opens on repeated failures and later half-opens, on a fake clock', async () => {
    for (let i = 0; i < 3; i++) {
      service({ status: 500, body: {} });
      groq(chatOk(VALID));
      await call();
    }
    requests.length = 0;
    groq(chatOk(VALID));
    await call(); // the breaker is open: no call to the service at all
    expect(serviceCalls()).toHaveLength(0);

    fakeClock.t += 15000; // exactly the cooldown: one trial goes through
    service({ status: 200, body: served('groq') });
    await call();
    expect(serviceCalls()).toHaveLength(1);
    expect(getClient().breaker.snapshot().state).toBe('closed');
  });
});

describe('the per-request attempt cap (at most two attempts per provider, ADR 0013)', () => {
  it('defaults to two', () => {
    expect(env.ai.maxAttemptsPerProvider).toBe(2);
  });

  it('a mid-call service failure may replay the chain once: one attempt by the service plus one by Node is two, never three', async () => {
    service({ throw: 'timeout' }); // the service may already have asked groq and huggingface
    groq({ status: 500, body: {} });
    hf({ status: 500, body: {} });
    await expect(call()).rejects.toMatchObject({ code: 'http_error' });
    const perProvider = (prefix) => providerCalls().filter((u) => u.startsWith(prefix)).length;
    expect(perProvider(env.ai.groq.baseUrl)).toBe(1); // Node's one; with the service's assumed one, two in total
    expect(perProvider(env.ai.huggingface.baseUrl)).toBe(1);
  });

  it('with the cap at one, a service that failed after reaching the providers is not replayed: the cap is enforced', async () => {
    env.ai.maxAttemptsPerProvider = 1;
    service({ throw: 'timeout' });
    await expect(call()).rejects.toMatchObject({ name: 'AiProviderError', code: 'unavailable' });
    expect(providerCalls()).toEqual([]);
  });

  it('the cap counts the attempts of the service when it answered: a provider the service tried is never asked again', async () => {
    service({ status: 200, body: exhausted(['groq']) });
    hf({ status: 500, body: {} });
    await expect(call()).rejects.toBeTruthy();
    expect(providerCalls().filter((u) => u.startsWith(env.ai.groq.baseUrl))).toHaveLength(0);
  });

  it('a refusal before any provider was asked (an invalid request) made no attempt, so even a cap of one allows the replay', async () => {
    env.ai.maxAttemptsPerProvider = 1;
    groq(chatOk(VALID));
    const messages = [{ role: 'system', content: 's' }, ...Array.from({ length: 300 }, () => ({ role: 'user', content: 'u' }))];
    expect(await call({ messages })).toEqual(VALID);
  });
});
