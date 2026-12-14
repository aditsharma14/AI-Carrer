import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const accountToken = require('../src/modules/identity/accountToken.service');
const accountTokenRepository = require('../src/modules/identity/accountToken.repository');
const { withFloor } = require('../src/lib/responseFloor');
const { sendEmail, devOutbox } = require('../src/lib/mailer');
const { verifyEmail, passwordReset, passwordChanged } = require('../src/lib/emailTemplates');
const { linkTo } = require('../src/modules/identity/accountMail');

afterEach(() => vi.restoreAllMocks());

const USER = '64b7f0f0f0f0f0f0f0f0f0f0';
const SECRET = 'A'.repeat(43);

describe('account tokens (AUTH-01): shape and storage', () => {
  it('stores only a hash of the secret, never the token', async () => {
    const created = [];
    vi.spyOn(accountTokenRepository, 'invalidateUnused').mockResolvedValue({});
    vi.spyOn(accountTokenRepository, 'create').mockImplementation(async (row) => { created.push(row); return row; });

    const token = await accountToken.issue({ userId: USER, purpose: 'reset_password' });
    const [userId, secret] = token.split('.');
    expect(userId).toBe(USER);
    expect(secret).toHaveLength(43); // 32 random bytes, base64url
    expect(created[0].tokenHash).toBe(accountToken.hash(secret));
    expect(created[0].tokenHash).toHaveLength(64);
    expect(JSON.stringify(created[0])).not.toContain(secret);
  });

  it('issues a different token every time, and spends the older unused ones', async () => {
    const spend = vi.spyOn(accountTokenRepository, 'invalidateUnused').mockResolvedValue({});
    vi.spyOn(accountTokenRepository, 'create').mockResolvedValue({});
    const a = await accountToken.issue({ userId: USER, purpose: 'verify_email', email: 'a@example.test' });
    const b = await accountToken.issue({ userId: USER, purpose: 'verify_email', email: 'a@example.test' });
    expect(a).not.toBe(b);
    expect(spend).toHaveBeenCalledWith(USER, 'verify_email', expect.anything());
  });

  it('refuses a malformed token before it reaches the database', async () => {
    const consume = vi.spyOn(accountTokenRepository, 'consume').mockResolvedValue({ ok: true });
    for (const bad of [undefined, null, 42, '', 'x', `${USER}`, `${USER}.`, `${USER}.short`, `not-an-id.${SECRET}`, `${USER}.${'A'.repeat(44)}`, `${USER}.${'!'.repeat(43)}`, `${USER.toUpperCase()}.${SECRET}`, 'a'.repeat(500)]) {
      expect(await accountToken.consume(bad, 'reset_password'), String(bad)).toBeNull();
    }
    expect(consume).not.toHaveBeenCalled();
  });

  it('looks a well-formed token up by user, purpose and the hash of its secret', async () => {
    const consume = vi.spyOn(accountTokenRepository, 'consume').mockResolvedValue({ ok: true });
    await accountToken.consume(`${USER}.${SECRET}`, 'verify_email');
    expect(consume).toHaveBeenCalledWith({ userId: USER, purpose: 'verify_email', tokenHash: accountToken.hash(SECRET) }, expect.anything());
  });

  it('applies the hourly limit by counting recent tokens', async () => {
    vi.spyOn(accountTokenRepository, 'countSince').mockResolvedValueOnce(2).mockResolvedValueOnce(3);
    expect(await accountToken.overHourlyLimit(USER, 'reset_password')).toBe(false);
    expect(await accountToken.overHourlyLimit(USER, 'reset_password')).toBe(true);
  });
});

describe('response floor', () => {
  it('does not return before the floor, on success or on error', async () => {
    const t0 = Date.now();
    await withFloor(80, async () => 1);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(75);
    const t1 = Date.now();
    await expect(withFloor(80, async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect(Date.now() - t1).toBeGreaterThanOrEqual(75);
  });
  it('adds nothing when the work already took longer', async () => {
    const t0 = Date.now();
    await withFloor(10, () => new Promise((r) => setTimeout(r, 40)));
    expect(Date.now() - t0).toBeLessThan(120);
  });
});

describe('the development mail transport', () => {
  it('keeps the whole message in memory and logs it; nothing is delivered', async () => {
    const { devTransport } = require('../src/lib/mailer');
    devOutbox.clear();
    const result = await sendEmail({ to: 'jane@example.test', subject: 'Hello', text: 'open https://app.test/reset#token=abc' }, { transport: devTransport });
    expect(result.delivered).toBe(true);
    expect(devOutbox.messages()).toEqual([expect.objectContaining({ to: 'jane@example.test', subject: 'Hello', text: expect.stringContaining('#token=abc') })]);
    devOutbox.clear();
    expect(devOutbox.messages()).toEqual([]);
  });

  it('is refused in production, because it logs links and tokens', () => {
    const run = (provider) =>
      spawnSync(process.execPath, ['-e', "require('./src/config/env')"], {
        cwd: process.cwd(),
        env: { ...process.env, NODE_ENV: 'production', EMAIL_PROVIDER: provider, JWT_ACCESS_SECRET: 'x'.repeat(40), JWT_REFRESH_SECRET: 'y'.repeat(40), MONGODB_URI: 'mongodb://localhost/x', CLIENT_ORIGIN: 'https://app.example.org', REDIS_HOST: 'redis' },
        encoding: 'utf8',
      });
    const dev = run('dev');
    expect(dev.status).not.toBe(0);
    expect(dev.stderr).toContain('EMAIL_PROVIDER=dev');
    expect(dev.stderr).toContain('refused in production');
    expect(run('log').stderr).not.toContain('EMAIL_PROVIDER=dev');
  });
});

describe('account emails', () => {
  it('put the token after the # so no server or Referer ever sees it, and escape what a person typed', () => {
    const link = linkTo('/reset-password', `${USER}.${SECRET}`);
    expect(link).toMatch(/\/reset-password#token=/);
    expect(link).not.toContain('?');
    const m = passwordReset({ name: '<img src=x onerror=1>', link, minutes: 30 });
    expect(m.html).not.toContain('<img');
    expect(m.text).toContain(link);
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(verifyEmail({ name: 'Ann', link, hours: 24 }).text).toContain('24 hours');
    expect(passwordChanged({ name: 'Ann' }).text).toMatch(/signed out/);
  });
});
