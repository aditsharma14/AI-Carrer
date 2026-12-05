import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
process.env.MONGODB_URI ||= 'mongodb://emb.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'x';
process.env.JWT_REFRESH_SECRET ||= 'x';
const env = require('../src/config/env');
const serviceClient = require('../src/ai/serviceClient');
const provider = require('../src/ai/client/providers/aiServiceEmbeddings');
const { getEmbeddingProvider } = require('../src/ai/client/providers');

const MODEL = 'all-MiniLM-L6-v2@1110a24';
const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('EMBEDDING_PROVIDER=aiservice', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    Object.assign(env.aiService, { url: 'http://ai.test', secret: 's', timeoutMs: 200, embedTimeoutMs: 200 });
    env.ai.embeddingModel = MODEL;
    serviceClient.getClient().breaker.recordSuccess();
  });

  it('is a registered embedding provider', () => {
    expect(getEmbeddingProvider('aiservice')).toBe(provider);
  });

  it('sends text, with the input type, and returns the vectors', async () => {
    const calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, body });
      return reply({ model: MODEL, dimensions: 2, vectors: body.texts.map(() => [1, 0]) });
    });
    expect(await provider.embedMany(['a', 'b'], { inputType: 'query' })).toEqual([[1, 0], [1, 0]]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('http://ai.test/v1/embed');
    expect(calls[0].body).toEqual({ texts: ['a', 'b'], inputType: 'query' });
  });

  it('splits batches at 64 texts and clips each text to the contract limit', async () => {
    const sizes = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_u, init) => {
      const body = JSON.parse(init.body);
      sizes.push(body.texts.length);
      expect(body.texts.every((t) => t.length <= 20000)).toBe(true);
      return reply({ model: MODEL, dimensions: 1, vectors: body.texts.map(() => [1]) });
    });
    const out = await provider.embedMany(Array(150).fill('y'.repeat(30000)));
    expect(out).toHaveLength(150);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(150);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(64);
    expect(provider.batches(Array(10).fill('z'.repeat(20000)).concat(['z'])).map((b) => b.length)).toEqual([10, 1]); // 200 000 characters per batch
  });

  it('refuses vectors from a different model than configured: they must never be mixed in one index', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => reply({ model: 'stub', dimensions: 1, vectors: [[1]] }));
    await expect(provider.embed('a')).rejects.toMatchObject({ name: 'AiProviderError', code: 'bad_output' });
  });

  it('is an error, not a fallback, when the service is down', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => { throw new TypeError('fetch failed'); });
    await expect(provider.embed('a')).rejects.toMatchObject({ name: 'AiProviderError', code: 'unreachable' });
  });
});
