import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { describeFeatures } = require('../src/lib/features');
const realEnv = require('../src/config/env');

// The startup line "features enabled" lists NAMES of what this process runs with, never a value.
const SECRETS = ['sk-live-AAAA1111', 'hf_BBBB2222', 'metrics-token-CCCC3333', 'redis-pass-DDDD4444', 'https://user:pw@mongo.example/db', 'https://ai-service.internal.example', 'smtp://user:smtp-pass-EEEE5555@mail.example'];
const productionEnv = (over = {}) => ({
  nodeEnv: 'production',
  ai: { provider: 'groq', fallbackProviders: ['huggingface'], embeddingProvider: 'huggingface', groq: { apiKey: SECRETS[0] }, huggingface: { token: SECRETS[1] } },
  email: { provider: 'smtp', smtpUrl: SECRETS[6] },
  rateLimit: { store: 'redis' },
  trustProxy: 1,
  cookie: { sameSite: 'lax', path: '/api/v1/auth' },
  metricsToken: SECRETS[2],
  redis: { password: SECRETS[3], host: 'redis.internal' },
  mongodbUri: SECRETS[4],
  runWorkerInApi: true,
  aiService: { url: SECRETS[5], secret: 'hmac-secret-FFFF6666', flags: { match: false, retrieval: false, llm: false, parse: false, coach: false, agent: false } },
  ...over,
});

describe('describeFeatures', () => {
  it('lists what is enabled and carries no value from the environment', () => {
    const out = describeFeatures(productionEnv());
    expect(out).toMatchObject({ aiProvider: 'groq', fallbackProviders: ['huggingface'], embeddingProvider: 'huggingface', email: 'smtp', rateLimitStore: 'redis', trustProxy: true, cookieSameSite: 'lax', metrics: 'token-protected', workerInApi: true, frontendFromApi: false });
    expect(out.aiService).toEqual({ configured: true, enabledCapabilities: [] });
    expect(out.warnings).toEqual([]);
    const text = JSON.stringify(out);
    for (const secret of [...SECRETS, 'hmac-secret-FFFF6666', 'redis.internal']) expect(text).not.toContain(secret);
  });

  it('names exactly the AI service capabilities whose flag is on', () => {
    const env = productionEnv({ aiService: { url: 'u', secret: 's', flags: { match: true, retrieval: false, llm: true, parse: false, coach: false, agent: true } } });
    expect(describeFeatures(env).aiService.enabledCapabilities).toEqual(['match', 'llm', 'agent']);
  });

  it('says the AI service is not configured when its address or secret is missing', () => {
    expect(describeFeatures(productionEnv({ aiService: { url: '', secret: '', flags: {} } })).aiService.configured).toBe(false);
  });

  it('warns, in fixed phrases, about legal settings that are usually a mistake in production', () => {
    const out = describeFeatures(productionEnv({ trustProxy: false, rateLimit: { store: 'memory' }, email: { provider: 'log' }, ai: { provider: 'stub', fallbackProviders: [], embeddingProvider: 'stub' } }));
    expect(out.warnings).toHaveLength(4);
    expect(out.warnings.join(' ')).toMatch(/TRUST_PROXY/);
    expect(out.warnings.join(' ')).toMatch(/memory/);
    expect(out.warnings.join(' ')).toMatch(/stub/);
  });

  it('is quiet outside production, and says the metrics endpoint state without the token', () => {
    const dev = describeFeatures(productionEnv({ nodeEnv: 'development', trustProxy: false, metricsToken: '' }));
    expect(dev.warnings).toEqual([]);
    expect(dev.metrics).toBe('open (non-production)');
    expect(describeFeatures(productionEnv({ metricsToken: '' })).metrics).toBe('disabled');
  });

  it('works on the real config object (every key it reads exists)', () => {
    const out = describeFeatures(realEnv);
    expect(out.aiProvider).toBeTruthy();
    expect(out.embeddingProvider).toBeTruthy();
    expect(out.email).toBeTruthy();
    expect(out.rateLimitStore).toBeTruthy();
    expect(typeof out.workerInApi).toBe('boolean');
    expect(Array.isArray(out.aiService.enabledCapabilities)).toBe(true);
  });
});
