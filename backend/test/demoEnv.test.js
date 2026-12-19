// Phase 2: DEMO_MODE configuration. A public demo must never start half-configured, and must never run with a guessable password.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { validateEnv } = require('../src/config/envSchema');

const base = { MONGODB_URI: 'mongodb://x/y', JWT_ACCESS_SECRET: 'a'.repeat(40), JWT_REFRESH_SECRET: 'b'.repeat(40) };

describe('DEMO_MODE configuration', () => {
  it('is off by default and needs no password', () => {
    expect(validateEnv({ ...base })).toEqual([]);
    expect(validateEnv({ ...base, DEMO_MODE: 'false' })).toEqual([]);
  });
  it('refuses to start in demo mode without a password', () => {
    expect(validateEnv({ ...base, DEMO_MODE: 'true' })).toContain('DEMO_PASSWORD is required when DEMO_MODE=true');
  });
  it('refuses a short demo password, and names the rule not the value', () => {
    const problems = validateEnv({ ...base, DEMO_MODE: 'true', DEMO_PASSWORD: 'short-pw' });
    expect(problems).toContain('DEMO_PASSWORD must be at least 12 characters');
    expect(problems.join(' ')).not.toContain('short-pw');
  });
  it('refuses a placeholder demo password in production', () => {
    const problems = validateEnv({ ...base, NODE_ENV: 'production', CLIENT_ORIGIN: 'https://x.example', REDIS_HOST: 'r', DEMO_MODE: 'true', DEMO_PASSWORD: 'change-me-change-me' });
    expect(problems.some((p) => p.startsWith('DEMO_PASSWORD'))).toBe(true);
  });
  it('accepts a long enough password', () => {
    expect(validateEnv({ ...base, DEMO_MODE: 'true', DEMO_PASSWORD: 'a-long-demo-pass-123' })).toEqual([]);
  });
  it('rejects a malformed DEMO_MODE', () => {
    expect(validateEnv({ ...base, DEMO_MODE: 'yes' })).toContain("DEMO_MODE must be 'true' or 'false'");
  });
});
