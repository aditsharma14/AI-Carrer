import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { assertProductionSecrets, productionSecretProblems, MIN_SECRET_LENGTH } = require('../src/config/secrets');

const strongA = 'k3J9xQ2vT7mZp1LwR8nYc5HdG0sBfA4eU6iO';
const strongB = 'q8W2eR5tY1uI7oP3aS6dF9gH0jK4lZ1xC2vB';

describe('production JWT secret validation (SEC-01)', () => {
  it('accepts two different, long, non-placeholder secrets', () => {
    expect(productionSecretProblems({ accessSecret: strongA, refreshSecret: strongB })).toEqual([]);
    expect(() => assertProductionSecrets({ accessSecret: strongA, refreshSecret: strongB })).not.toThrow();
  });

  it('rejects secrets shorter than the minimum', () => {
    expect('a'.length).toBeLessThan(MIN_SECRET_LENGTH);
    expect(() => assertProductionSecrets({ accessSecret: 'a', refreshSecret: 'b' })).toThrow(/at least 32 characters/);
  });

  it('rejects identical access and refresh secrets', () => {
    expect(() => assertProductionSecrets({ accessSecret: strongA, refreshSecret: strongA })).toThrow(/must be different/);
  });

  it('rejects the placeholders this repository ships, even when long enough', () => {
    for (const placeholder of [
      'change-me-access-change-me-access-change-me',
      'dev-only-access-secret-dev-only-access-secret',
      'your-super-secret-jwt-key-goes-here-1234567',
      'this-is-an-example-secret-value-1234567890',
    ]) {
      expect(() => assertProductionSecrets({ accessSecret: placeholder, refreshSecret: strongB })).toThrow(
        /placeholder/
      );
    }
  });

  it('reports every problem at once and never prints the secret values', () => {
    let message = '';
    try {
      assertProductionSecrets({ accessSecret: 'zzzqqq', refreshSecret: 'zzzqqq' });
    } catch (err) {
      message = err.message;
    }
    expect(message).toMatch(/JWT_ACCESS_SECRET/);
    expect(message).toMatch(/JWT_REFRESH_SECRET/);
    expect(message).toMatch(/must be different/);
    expect(message).not.toContain('zzzqqq'); // the value itself is not echoed
  });

  it('is rejected at boot: config/env.js throws in production, and not in development', () => {
    const envFile = fileURLToPath(new URL('../src/config/env.js', import.meta.url));
    const run = (env) =>
      execFileSync(process.execPath, ['-e', 'require(process.argv[1]); console.log("LOADED")', envFile], {
        env: { ...process.env, MONGODB_URI: 'mongodb://x', CLIENT_ORIGIN: 'https://app.example.org', REDIS_HOST: 'redis', GROQ_API_KEY: '', HF_TOKEN: '', ...env },
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });

    expect(() => run({ NODE_ENV: 'production', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'a' })).toThrow();
    expect(run({ NODE_ENV: 'production', JWT_ACCESS_SECRET: strongA, JWT_REFRESH_SECRET: strongB })).toContain('LOADED');
    expect(run({ NODE_ENV: 'development', JWT_ACCESS_SECRET: 'a', JWT_REFRESH_SECRET: 'b' })).toContain('LOADED');
  });
});
