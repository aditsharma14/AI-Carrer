// The four rate-limit tiers can be tuned by environment variable (the auth and IP ones already could): needed to fuzz a throwaway stack
// (docs/evidence/schemathesis-2026-12-20.txt) without 429s hiding the logic behind them. Unset, the defaults hold.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const tiers = (env) => {
  const out = execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./src/middleware/rateLimit.middleware').TIERS))"], {
    cwd: path.resolve(__dirname, '..'),
    env: { ...process.env, NODE_ENV: 'test', ...env },
    encoding: 'utf8',
  });
  return JSON.parse(out.slice(out.indexOf('{"auth"'))); // dotenv prints a banner first
};

describe('rate limit tiers from the environment', () => {
  it('keep their defaults when nothing is set', () => {
    const t = tiers({
      RATE_LIMIT_GENERAL_MAX: '',
      RATE_LIMIT_AI_MAX: '',
      RATE_LIMIT_AUTH_MAX: '',
      RATE_LIMIT_IP_MAX: '',
    });
    expect([t.auth.limit, t.aiHeavy.limit, t.general.limit, t.ip.limit]).toEqual([20, 10, 120, 3000]);
  });

  it('take RATE_LIMIT_GENERAL_MAX and RATE_LIMIT_AI_MAX when set', () => {
    const t = tiers({
      RATE_LIMIT_GENERAL_MAX: '5000',
      RATE_LIMIT_AI_MAX: '700',
    });
    expect(t.general.limit).toBe(5000);
    expect(t.aiHeavy.limit).toBe(700);
  });
});
