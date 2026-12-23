import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { VARS, validateEnv, assertValidEnv } = require('../src/config/envSchema');

const GOOD_PROD = {
  NODE_ENV: 'production',
  MONGODB_URI: 'mongodb://mongo:27017/app?replicaSet=rs0',
  REDIS_HOST: 'redis',
  CLIENT_ORIGIN: 'https://app.example.org',
  JWT_ACCESS_SECRET: 'k3Jd8sLq0Zx1VbN7mQp2Wr5TyUe9AoHc',
  JWT_REFRESH_SECRET: 'Pw4Gh6Ys8Df1Jk3Lz5Xc7Vb9Nm0QaSdE',
};
const problems = (over = {}, base = GOOD_PROD) => validateEnv({ ...base, ...over });
const without = (key) => { const copy = { ...GOOD_PROD }; delete copy[key]; return copy; };

describe('env schema: baseline', () => {
  it('accepts a complete production configuration', () => {
    expect(problems()).toEqual([]);
  });
  it('accepts a minimal development configuration (defaults stay convenient)', () => {
    expect(validateEnv({ MONGODB_URI: 'mongodb://localhost:27017/x', JWT_ACCESS_SECRET: 'dev', JWT_REFRESH_SECRET: 'dev2' })).toEqual([]);
  });
});

describe('env schema: required and production-required', () => {
  it.each(['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'])('%s is required in every environment', (key) => {
    expect(validateEnv({ ...without(key), NODE_ENV: 'development' })).toContain(`${key} is required`);
  });
  it.each(['CLIENT_ORIGIN', 'REDIS_HOST'])('%s is required in production only', (key) => {
    expect(validateEnv(without(key))).toContain(`${key} is required in production`);
    expect(validateEnv({ ...without(key), NODE_ENV: 'development' }).join()).not.toContain(key);
  });
  it('does not require REDIS_HOST when the rate limiter is in memory', () => {
    expect(validateEnv({ ...without('REDIS_HOST'), RATE_LIMIT_STORE: 'memory' })).toEqual([]);
  });
});

describe('env schema: secrets', () => {
  it.each([
    ['JWT_ACCESS_SECRET', 'change-me-access'],
    ['JWT_REFRESH_SECRET', 'changeme-changeme-changeme-changeme'],
    ['JWT_ACCESS_SECRET', 'short'],
  ])('rejects %s=%s in production', (key, value) => {
    expect(problems({ [key]: value }).join()).toContain(key);
  });
  it('rejects identical JWT secrets in production', () => {
    expect(problems({ JWT_REFRESH_SECRET: GOOD_PROD.JWT_ACCESS_SECRET }).join()).toMatch(/must be different/);
  });
  it.each(['AI_SERVICE_SECRET', 'AGENT_TOOL_TOKEN_SECRET', 'METRICS_TOKEN', 'GROQ_API_KEY', 'HF_TOKEN'])('rejects a placeholder %s in production', (key) => {
    expect(problems({ [key]: 'changeme' }).join()).toContain(key);
    expect(problems({ [key]: 'your-key-here-please-replace' }).join()).toContain(key);
    expect(problems({ [key]: 'q8Zr2Lm5Xv9Bn3Tk7Wd1' })).toEqual([]);
  });
  it('allows placeholders outside production (development and tests keep their defaults)', () => {
    expect(validateEnv({ MONGODB_URI: 'mongodb://x/y', JWT_ACCESS_SECRET: 'change-me-access', JWT_REFRESH_SECRET: 'change-me-refresh', GROQ_API_KEY: 'changeme' })).toEqual([]);
  });
  it('requires the AI service secret in production when the service URL is set', () => {
    expect(problems({ AI_SERVICE_URL: 'http://ai-service:5001' }).join()).toContain('AI_SERVICE_SECRET is required');
  });
  it('requires a provider key in production when that provider is used, including as fallback or embeddings', () => {
    expect(problems({ AI_PROVIDER: 'groq' }).join()).toContain('GROQ_API_KEY is required');
    expect(problems({ AI_FALLBACK_PROVIDERS: 'stub, groq' }).join()).toContain('GROQ_API_KEY is required');
    expect(problems({ EMBEDDING_PROVIDER: 'huggingface' }).join()).toContain('HF_TOKEN is required');
    expect(problems({ AI_PROVIDER: 'groq', GROQ_API_KEY: 'q8Zr2Lm5Xv9Bn3Tk7Wd1' })).toEqual([]);
  });
  it('requires SMTP_URL when email goes through SMTP', () => {
    expect(problems({ EMAIL_PROVIDER: 'smtp' }).join()).toContain('SMTP_URL');
  });
  it('never prints a secret value in a message', () => {
    const msg = problems({ JWT_ACCESS_SECRET: 'change-me-access', METRICS_TOKEN: 'changeme' }).join('|');
    expect(msg).not.toContain('change-me-access');
    expect(msg).not.toContain('changeme');
  });
});

describe('env schema: types and ranges (every environment)', () => {
  const dev = { MONGODB_URI: 'mongodb://x/y', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'b' };
  const bad = (over) => validateEnv({ ...dev, ...over });
  it.each([
    [{ PORT: 'abc' }, 'PORT must be an integer'],
    [{ PORT: '70000' }, 'PORT must be at most 65535'],
    [{ PORT: '0' }, 'PORT must be at least 1'],
    [{ AI_TIMEOUT_MS: '1.5' }, 'AI_TIMEOUT_MS must be an integer'],
    [{ AGENT_MAX_STEPS: '0' }, 'AGENT_MAX_STEPS must be at least 1'],
    [{ REDIS_TLS: 'yes' }, "REDIS_TLS must be 'true' or 'false'"],
    [{ AI_PROVIDER: 'openai' }, 'AI_PROVIDER must be one of: stub, groq, huggingface, ollama'],
    [{ NODE_ENV: 'prod' }, 'NODE_ENV must be one of: development, test, production'],
    [{ AI_PRICING: '{nope' }, 'AI_PRICING must be valid JSON'],
    [{ OLLAMA_BASE_URL: 'not a url' }, 'OLLAMA_BASE_URL must be a URL'],
    [{ JWT_ACCESS_TTL: 'soon' }, 'JWT_ACCESS_TTL has an invalid format'],
    [{ LOG_LEVEL: 'verbose' }, 'LOG_LEVEL must be one of: error, warn, info, debug'],
  ])('%j -> %s', (over, message) => {
    expect(bad(over)).toContain(message);
  });
  it('checks the MONGODB_URI shape in production only (scripts use placeholders), and accepts multi-host replica-set URIs', () => {
    expect(bad({ MONGODB_URI: 'bench-placeholder' })).toEqual([]);
    expect(problems({ MONGODB_URI: 'http://x' })).toContain('MONGODB_URI must use mongodb: or mongodb+srv:');
    expect(problems({ MONGODB_URI: 'not-a-uri' }).join()).toMatch(/MONGODB_URI must (use|be)/);
    expect(problems({ MONGODB_URI: 'mongodb://a:27017,b:27017,c:27017/app?replicaSet=rs0' })).toEqual([]);
    expect(problems({ MONGODB_URI: 'mongodb+srv://user:pw@cluster0.abcde.mongodb.net/app' })).toEqual([]);
  });
  it('lists every problem at once and an empty string counts as unset', () => {
    const list = bad({ PORT: 'x', AI_TIMEOUT_MS: 'y', LOG_LEVEL: '' });
    expect(list).toHaveLength(2);
  });
});

describe('env schema: coverage and boot', () => {
  it('declares every environment variable the source reads', () => {
    const declared = new Set(VARS.map((v) => v.name));
    const missing = new Set();
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) {
          for (const m of fs.readFileSync(full, 'utf8').matchAll(/process\.env\.([A-Z0-9_]+)/g)) if (!declared.has(m[1]) && !full.endsWith('envSchema.js') && !m[1].startsWith('__STRYKER_')) missing.add(m[1]); // __STRYKER_* is injected into the source by the mutation run, not read by the app
        }
      }
    };
    walk(path.resolve(__dirname, '../src'));
    expect([...missing]).toEqual([]);
  });

  it('assertValidEnv throws one message listing the problems', () => {
    expect(() => assertValidEnv({ NODE_ENV: 'production' })).toThrow(/Invalid configuration, refusing to start:[\s\S]*CLIENT_ORIGIN is required in production[\s\S]*MONGODB_URI is required/);
  });

  it('the process refuses to boot with a clear message and a non-zero exit', () => {
    const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_ENV: 'production', MONGODB_URI: 'mongodb://localhost:1/x', JWT_ACCESS_SECRET: GOOD_PROD.JWT_ACCESS_SECRET, JWT_REFRESH_SECRET: GOOD_PROD.JWT_REFRESH_SECRET, METRICS_TOKEN: 'changeme' };
    // cwd is a scratch dir so dotenv cannot pick up a developer's backend/.env (the test must not depend on the machine)
    const run = spawnSync(process.execPath, [path.resolve(__dirname, '../src/server.js')], { cwd: require('os').tmpdir(), env, encoding: 'utf8', timeout: 20000 });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toMatch(/Invalid configuration, refusing to start/);
    expect(run.stderr).toMatch(/CLIENT_ORIGIN is required in production/);
    expect(run.stderr).toMatch(/METRICS_TOKEN looks like a placeholder/);
    expect(run.stderr).not.toContain('changeme');
  });
});

// Review of the round 1 lease fix: a heartbeat that is not comfortably shorter than the lease lets the lease run out between two beats,
// and a live worker's job is then reclaimed. The lease is meant to be three beats long (queue/runAiJob.js).
describe('env schema: the job heartbeat against the lease', () => {
  const dev = (over) => validateEnv({ MONGODB_URI: 'mongodb://x', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'b', ...over });
  it('refuses a heartbeat as long as the lease, or longer', () => {
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_HEARTBEAT_MS: '60000' }).join('\n')).toMatch(/AI_JOB_HEARTBEAT_MS.*(third|three).*AI_JOB_LEASE_MS/);
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_HEARTBEAT_MS: '90000' })).not.toEqual([]);
  });
  it('refuses a heartbeat above a third of the lease, and accepts exactly a third and anything shorter', () => {
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_HEARTBEAT_MS: '20001' })).not.toEqual([]);
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_HEARTBEAT_MS: '20000' })).toEqual([]);
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_HEARTBEAT_MS: '1000' })).toEqual([]);
  });
  it('measures a heartbeat against the default lease (ten minutes) when no lease is set', () => {
    expect(dev({ AI_JOB_HEARTBEAT_MS: '300000' })).not.toEqual([]);
    expect(dev({ AI_JOB_HEARTBEAT_MS: '200000' })).toEqual([]);
  });
  it('a lease alone is fine: the heartbeat then defaults to a third of it', () => {
    expect(dev({ AI_JOB_LEASE_MS: '3000' })).toEqual([]);
  });
  it('the check applies in production too, and the process refuses to start', () => {
    expect(() => assertValidEnv({ ...GOOD_PROD, AI_JOB_LEASE_MS: '1000', AI_JOB_HEARTBEAT_MS: '1000' })).toThrow(/AI_JOB_HEARTBEAT_MS/);
  });
});

describe('env schema: the maximum run time of a job against its lease (audit round 2, m1)', () => {
  const dev = (over) => validateEnv({ MONGODB_URI: 'mongodb://x', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'b', ...over });
  it('refuses a maximum run time that is not longer than the lease: the lease would be the shorter limit', () => {
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_MAX_RUN_MS: '60000' }).join('\n')).toMatch(/AI_JOB_MAX_RUN_MS.*longer than.*AI_JOB_LEASE_MS/);
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_MAX_RUN_MS: '30000' })).not.toEqual([]);
    expect(dev({ AI_JOB_LEASE_MS: '60000', AI_JOB_MAX_RUN_MS: '60001' })).toEqual([]);
  });
  it('measures it against the default lease (ten minutes) when no lease is set, and accepts it unset', () => {
    expect(dev({ AI_JOB_MAX_RUN_MS: '600000' })).not.toEqual([]);
    expect(dev({ AI_JOB_MAX_RUN_MS: '600001' })).toEqual([]);
    expect(dev({})).toEqual([]);
  });
  it('is an integer of at least one', () => {
    expect(dev({ AI_JOB_MAX_RUN_MS: '0' })).not.toEqual([]);
    expect(dev({ AI_JOB_MAX_RUN_MS: 'soon' })).not.toEqual([]);
  });
  it('the check applies in production too', () => {
    expect(() => assertValidEnv({ ...GOOD_PROD, AI_JOB_LEASE_MS: '60000', AI_JOB_MAX_RUN_MS: '60000' })).toThrow(/AI_JOB_MAX_RUN_MS/);
  });
});
