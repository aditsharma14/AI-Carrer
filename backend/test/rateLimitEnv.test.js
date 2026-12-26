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

// Each sign-in tier reads its own variable. A misspelt name would be silently ignored (the default would hold), so every name is asserted
// here, once with a different number each, so one tier cannot be reading another's variable.
const OWN = {
  login: ['RATE_LIMIT_LOGIN_MAX', 100],
  signup: ['RATE_LIMIT_SIGNUP_MAX', 200],
  signupFailed: ['RATE_LIMIT_SIGNUP_FAILED_MAX', 60],
  malformed: ['RATE_LIMIT_MALFORMED_MAX', 100],
  forgot: ['RATE_LIMIT_FORGOT_MAX', 150],
  resetLink: ['RATE_LIMIT_LINK_MAX', 60],
  verifyLink: ['RATE_LIMIT_LINK_MAX', 60],
  emailChangeLink: ['RATE_LIMIT_LINK_MAX', 60],
  invitationLink: ['RATE_LIMIT_LINK_MAX', 60],
  demo: ['RATE_LIMIT_DEMO_MAX', 300],
  refresh: ['RATE_LIMIT_REFRESH_MAX', 30],
  refreshIp: ['RATE_LIMIT_REFRESH_IP_MAX', 300],
};
const NAMES = [...new Set(Object.values(OWN).map(([name]) => name))];
const cleared = Object.fromEntries([...NAMES, 'RATE_LIMIT_AUTH_MAX'].map((name) => [name, '']));

// In this process, not in a child: the mutation run records which test reaches which line in the process that runs the tests.
const modulePath = require.resolve('../src/middleware/rateLimit.middleware');
const tiersHere = (environment) => {
  const names = Object.keys(environment);
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  for (const name of names) process.env[name] = environment[name];
  const cached = require.cache[modulePath];
  delete require.cache[modulePath];
  try {
    return JSON.parse(JSON.stringify(require(modulePath).TIERS));
  } finally {
    for (const name of names) (before[name] === undefined ? delete process.env[name] : (process.env[name] = before[name]));
    delete require.cache[modulePath];
    if (cached) require.cache[modulePath] = cached;
  }
};

describe('the sign-in tiers from the environment', () => {
  it('keep their documented defaults when nothing is set', () => {
    const t = tiersHere(cleared);
    for (const [tier, [, fallback]] of Object.entries(OWN)) expect([tier, t[tier].limit]).toEqual([tier, fallback]);
  });

  it('each read their own variable', () => {
    const t = tiersHere({ ...cleared, ...Object.fromEntries(NAMES.map((name, i) => [name, String(1000 + i)])) });
    for (const [tier, [name]] of Object.entries(OWN)) expect([tier, t[tier].limit]).toEqual([tier, 1000 + NAMES.indexOf(name)]);
  });

  it('are all raised by RATE_LIMIT_AUTH_MAX, and their own variable wins over it', () => {
    const raised = tiersHere({ ...cleared, RATE_LIMIT_AUTH_MAX: '777' });
    for (const tier of Object.keys(OWN)) expect([tier, raised[tier].limit]).toEqual([tier, 777]);
    expect(raised.auth.limit).toBe(777);
    const own = tiersHere({ ...cleared, RATE_LIMIT_AUTH_MAX: '777', RATE_LIMIT_LOGIN_MAX: '12' });
    expect([own.login.limit, own.signup.limit]).toEqual([12, 777]);
  });
});
