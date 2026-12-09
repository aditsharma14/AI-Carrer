import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const aiClient = require('../src/ai/client/aiClient');
const ledger = require('../src/ai/client/ledger');
const { COMPLETION_PROVIDERS } = require('../src/ai/client/providers');
const { AiProviderError } = require('../src/ai/client/providers/errors');

const call = () => aiClient.complete({ promptVersion: 'atsScorer.v1', messages: [{ role: 'user', content: 'hi' }] });
const ok = (text) => ({ complete: vi.fn(async () => ({ content: text, tokensIn: 5, tokensOut: 2 })) });
const failing = (code) => ({ complete: vi.fn(async () => { throw new AiProviderError(`boom ${code}`, { code }); }) });

let saved;
beforeEach(() => {
  saved = { provider: env.ai.provider, fallbackProviders: env.ai.fallbackProviders, registry: { ...COMPLETION_PROVIDERS } };
  env.ai.provider = 'groq';
  env.ai.fallbackProviders = ['ollama', 'huggingface'];
  aiClient.resetBreakers();
  aiClient.resetStats();
  ledger.reset();
});
afterEach(() => {
  Object.assign(env.ai, { provider: saved.provider, fallbackProviders: saved.fallbackProviders });
  Object.assign(COMPLETION_PROVIDERS, saved.registry);
  aiClient.resetBreakers();
});
const use = (g, o, h) => {
  COMPLETION_PROVIDERS.groq = () => g;
  COMPLETION_PROVIDERS.ollama = () => o;
  COMPLETION_PROVIDERS.huggingface = () => h;
};

describe('fallback chain Groq -> Ollama -> Hugging Face', () => {
  it('the chain is in that order', () => {
    expect(aiClient.providerChain()).toEqual(['groq', 'ollama', 'huggingface']);
  });
  it('Groq down: Ollama answers and Hugging Face is untouched', async () => {
    const [g, o, h] = [failing('unreachable'), ok('from ollama'), ok('from hf')];
    use(g, o, h);
    expect(await call()).toBe('from ollama');
    expect(h.complete).not.toHaveBeenCalled();
  });
  it('Groq and Ollama down: Hugging Face answers, 1 fallback counted, every attempt in the ledger', async () => {
    const [g, o, h] = [failing('rate_limited'), failing('timeout'), ok('from hf')];
    use(g, o, h);
    expect(await call()).toBe('from hf');
    expect(g.complete).toHaveBeenCalledTimes(1);
    expect(o.complete).toHaveBeenCalledTimes(1);
    expect(aiClient.getStats().fallbacks).toBe(1); // counted once per request served by a non-primary provider
    expect(ledger.rows().map((r) => [r.provider, r.outcome])).toEqual([['groq', 'error'], ['ollama', 'error'], ['huggingface', 'success']]);
  });
  it('all three down: the last error is thrown', async () => {
    use(failing('unreachable'), failing('unreachable'), failing('timeout'));
    await expect(call()).rejects.toMatchObject({ code: 'timeout' });
  });
});
