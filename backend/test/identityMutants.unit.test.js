import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const bcrypt = require('../src/modules/identity/passwordHash');
const transaction = require('../src/lib/transaction');
const userRepository = require('../src/modules/identity/user.repository');
const sessionRepository = require('../src/modules/identity/session.repository');
const accountTokenRepository = require('../src/modules/identity/accountToken.repository');
const credentials = require('../src/modules/identity/credentials');
const accountTokenService = require('../src/modules/identity/accountToken.service');
const auditService = require('../src/modules/audit/audit.service');
const emailChange = require('../src/modules/identity/emailChange.service');

// What the mutation run of the identity code found nobody checking (docs/quality/progress.md): the exact shape of a link, how long it
// lives, that every write of a grant carries the transaction it belongs to, and what the email change records and returns.
// No database: the repositories are replaced, so each test says what the code asked of them.
afterEach(() => vi.restoreAllMocks());
const S = { id: 'session' };
const ID = '0123456789abcdef01234567';
const SECRET = 'A'.repeat(43);

describe('the secret of a link', () => {
  it('is stored as the sha256 of the secret in hex, which is how a link is found again', () => {
    expect(accountTokenService.hash('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('issuing a link', () => {
  it('stores the hash, the address and the version, ends the older links, and uses the transaction for both writes', async () => {
    const invalidate = vi.spyOn(accountTokenRepository, 'invalidateUnused').mockResolvedValue();
    const create = vi.spyOn(accountTokenRepository, 'create').mockResolvedValue();
    const token = await accountTokenService.issue({ userId: ID, purpose: 'verify_email', email: 'a@b.test', credentialVersion: 4 }, { session: S });
    const [userId, secret] = token.split('.');
    expect(userId).toBe(ID);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(invalidate).toHaveBeenCalledWith(ID, 'verify_email', { session: S });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ userId: ID, purpose: 'verify_email', tokenHash: crypto.createHash('sha256').update(secret).digest('hex'), email: 'a@b.test', credentialVersion: 4 }),
      { session: S },
    );
  });

  it('lives as long as its purpose says: a reset is short, anything else follows the verify setting', async () => {
    vi.spyOn(accountTokenRepository, 'invalidateUnused').mockResolvedValue();
    const create = vi.spyOn(accountTokenRepository, 'create').mockResolvedValue();
    expect(env.accountTokens.resetTtlMs).not.toBe(env.accountTokens.verifyTtlMs);
    for (const [purpose, ttl] of [['reset_password', env.accountTokens.resetTtlMs], ['verify_email', env.accountTokens.verifyTtlMs], ['change_email', env.accountTokens.verifyTtlMs]]) {
      const before = Date.now();
      await accountTokenService.issue({ userId: ID, purpose });
      const { expiresAt } = create.mock.calls.at(-1)[0];
      expect(expiresAt.getTime() - before).toBeGreaterThanOrEqual(ttl);
      expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(ttl);
    }
  });

  it('records no address and version 0 when none is given', async () => {
    vi.spyOn(accountTokenRepository, 'invalidateUnused').mockResolvedValue();
    const create = vi.spyOn(accountTokenRepository, 'create').mockResolvedValue();
    await accountTokenService.issue({ userId: ID, purpose: 'verify_email' });
    expect(create.mock.calls[0][0]).toMatchObject({ email: null, credentialVersion: 0 });
  });
});

describe('reading a link before the database is asked', () => {
  const ok = `${ID}.${SECRET}`;
  it('accepts the exact shape: 24 hex digits, a dot, 43 characters of base64url', () => {
    expect(accountTokenService.parse(ok)).toEqual({ userId: ID, secret: SECRET });
    expect(accountTokenService.parse(`${ID}.${'a-_Z09'.repeat(7)}z`)).toMatchObject({ userId: ID });
  });

  it.each([
    ['not a string', 12345],
    ['a list', [ok]],
    ['no dot', `${ID}${SECRET}`],
    ['nothing before the dot', `.${SECRET}`],
    ['a user id of 12 characters, which mongoose also reads as an id', `abcdefghijkl.${SECRET}`],
    ['a user id in capitals, which would name the same user twice', `${ID.toUpperCase()}.${SECRET}`],
    ['not an id at all', `zzz.${SECRET}`],
    ['a secret one short', `${ID}.${SECRET.slice(1)}`],
    ['a secret one long', `${ID}.${SECRET}A`],
    ['a bad character at the start of the secret', `${ID}.!${SECRET.slice(1)}`],
    ['a bad character at the end of the secret', `${ID}.${SECRET.slice(1)}!`],
    ['a bad character in the middle', `${ID}.${SECRET.slice(0, 20)}+${SECRET.slice(21)}`],
    ['a very long string', `${ID}.${SECRET}${'A'.repeat(300)}`],
  ])('refuses %s', (_name, token) => {
    expect(accountTokenService.parse(token)).toBeNull();
  });
});

describe('spending a link', () => {
  it('asks the database nothing for a link that is malformed, and answers null', async () => {
    const consume = vi.spyOn(accountTokenRepository, 'consume');
    await expect(accountTokenService.consume('garbage', 'verify_email')).resolves.toBeNull();
    expect(consume).not.toHaveBeenCalled();
  });

  it('spends it by user, purpose and the hash of the secret, inside the given transaction', async () => {
    const row = { userId: ID };
    const consume = vi.spyOn(accountTokenRepository, 'consume').mockResolvedValue(row);
    await expect(accountTokenService.consume(`${ID}.${SECRET}`, 'reset_password', { session: S })).resolves.toBe(row);
    expect(consume).toHaveBeenCalledWith({ userId: ID, purpose: 'reset_password', tokenHash: accountTokenService.hash(SECRET) }, { session: S });
  });
});

describe('how many links were sent this hour', () => {
  it('counts from one hour ago, and is over the limit at the limit', async () => {
    const countSince = vi.spyOn(accountTokenRepository, 'countSince').mockResolvedValue(env.accountTokens.maxPerHour);
    const before = Date.now();
    await expect(accountTokenService.overHourlyLimit(ID, 'verify_email')).resolves.toBe(true);
    const since = countSince.mock.calls[0][2].getTime();
    expect(before - since).toBeGreaterThanOrEqual(3_600_000 - 5);
    expect(Date.now() - since).toBeLessThanOrEqual(3_600_000 + 5_000);
    countSince.mockResolvedValue(env.accountTokens.maxPerHour - 1);
    await expect(accountTokenService.overHourlyLimit(ID, 'verify_email')).resolves.toBe(false);
  });

  it('ends every unused link of a kind through the repository, with the options it is given', async () => {
    const invalidate = vi.spyOn(accountTokenRepository, 'invalidateUnused').mockResolvedValue({ ok: 1 });
    await expect(accountTokenService.invalidateAllUnused(ID, 'reset_password', { session: S })).resolves.toEqual({ ok: 1 });
    expect(invalidate).toHaveBeenCalledWith(ID, 'reset_password', { session: S });
  });
});

describe('the credentials of a person', () => {
  it('ends sessions and links inside the transaction it is given', async () => {
    const revoke = vi.spyOn(sessionRepository, 'revokeAllForUser').mockResolvedValue();
    const links = vi.spyOn(accountTokenRepository, 'invalidateAllUnused').mockResolvedValue();
    await credentials.endSessionsAndLinks(ID, { session: S });
    expect(revoke).toHaveBeenCalledWith(ID, { session: S });
    expect(links).toHaveBeenCalledWith(ID, { session: S });
  });

  it('checks the version inside the transaction it is given', async () => {
    const touch = vi.spyOn(userRepository, 'touchAtVersion').mockResolvedValue(true);
    await expect(credentials.stillAsChecked({ _id: ID, credentialVersion: 2 }, { session: S })).resolves.toBe(true);
    expect(touch).toHaveBeenCalledWith(ID, 2, { session: S });
  });

  it('asks for the password again: a wrong one, and a missing person, are the same 403 REAUTH_FAILED', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValueOnce({ _id: ID, passwordHash: 'h' });
    vi.spyOn(bcrypt, 'compare').mockResolvedValueOnce(false);
    const wrong = await credentials.reauthenticate(ID, 'nope').catch((e) => e);
    expect(wrong).toMatchObject({ statusCode: 403, code: 'REAUTH_FAILED' });
    expect(wrong.message.length).toBeGreaterThan(0);

    vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(null);
    const compare = vi.spyOn(bcrypt, 'compare');
    compare.mockClear();
    await expect(credentials.reauthenticate(ID, 'x')).rejects.toMatchObject({ statusCode: 403, code: 'REAUTH_FAILED' });
    expect(compare).not.toHaveBeenCalled();
  });

  it('returns the person as they were when the right password was given', async () => {
    const user = { _id: ID, passwordHash: 'h' };
    vi.spyOn(userRepository, 'findById').mockResolvedValue(user);
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    await expect(credentials.reauthenticate(ID, 'right')).resolves.toBe(user);
  });
});

describe('the email change records and answers', () => {
  const USER = { _id: ID, name: 'Una', email: 'una@example.test', passwordHash: 'h' };
  const mail = () => ({ sendEmailChangeConfirmation: vi.fn().mockResolvedValue(true), sendEmailChangedNotice: vi.fn().mockResolvedValue(true) });
  const inTransaction = () => vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(S));

  function readyToAsk() {
    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValue(false);
    inTransaction();
  }

  it('trims and lowercases the new address before comparing it to the old one', async () => {
    readyToAsk();
    await expect(emailChange.requestEmailChange(ID, { newEmail: '  UNA@example.test  ', currentPassword: 'p' }, { mail: mail() })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('tells the codes apart: not found, wrong password, same address, taken, too many', async () => {
    readyToAsk();
    vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(null);
    await expect(emailChange.requestEmailChange(ID, { newEmail: 'n@e.test', currentPassword: 'p' }, { mail: mail() })).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    vi.spyOn(bcrypt, 'compare').mockResolvedValueOnce(false);
    const wrong = await emailChange.requestEmailChange(ID, { newEmail: 'n@e.test', currentPassword: 'p' }, { mail: mail() }).catch((e) => e);
    expect(wrong).toMatchObject({ statusCode: 400 });
    expect(wrong.message.length).toBeGreaterThan(0);
    const same = await emailChange.requestEmailChange(ID, { newEmail: USER.email, currentPassword: 'p' }, { mail: mail() }).catch((e) => e);
    expect(same).toMatchObject({ statusCode: 400 });
    expect(same.message.length).toBeGreaterThan(0);
    expect(same.message).not.toBe(wrong.message);
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValueOnce({ _id: 'other' });
    const taken = await emailChange.requestEmailChange(ID, { newEmail: 'n@e.test', currentPassword: 'p' }, { mail: mail() }).catch((e) => e);
    expect(taken).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    expect(taken.message.length).toBeGreaterThan(0);
    vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValueOnce(true);
    const many = await emailChange.requestEmailChange(ID, { newEmail: 'n@e.test', currentPassword: 'p' }, { mail: mail() }).catch((e) => e);
    expect(many).toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
    expect(many.message.length).toBeGreaterThan(0);
  });

  it('refuses when the credentials changed between the check and the write, and sends nothing', async () => {
    readyToAsk();
    vi.spyOn(userRepository, 'touchAtVersion').mockResolvedValue(false);
    const issue = vi.spyOn(accountTokenService, 'issue');
    const m = mail();
    const error = await emailChange.requestEmailChange(ID, { newEmail: 'n@e.test', currentPassword: 'p' }, { mail: m }).catch((e) => e);
    expect(error).toMatchObject({ statusCode: 400 });
    expect(error.message.length).toBeGreaterThan(0);
    expect(issue).not.toHaveBeenCalled();
    expect(m.sendEmailChangeConfirmation).not.toHaveBeenCalled();
  });

  it('writes the check and the link in the same transaction, and audits the request against the person', async () => {
    readyToAsk();
    const touch = vi.spyOn(userRepository, 'touchAtVersion').mockResolvedValue(true);
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue(`${ID}.secret`);
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    await expect(emailChange.requestEmailChange(ID, { newEmail: 'n@e.test', currentPassword: 'p' }, { mail: mail() })).resolves.toEqual({ pending: true });
    expect(touch).toHaveBeenCalledWith(ID, 0, { session: S });
    expect(issue.mock.calls[0][1]).toEqual({ session: S });
    expect(record).toHaveBeenCalledWith(null, ID, 'auth.email_change_requested', { targetType: 'User', targetId: ID });
  });

  it('refuses a link of the wrong shape without opening a transaction', async () => {
    const run = vi.spyOn(transaction, 'run');
    await expect(emailChange.confirmEmailChange({ token: 'nope' }, { mail: mail() })).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN' });
    expect(run).not.toHaveBeenCalled();
  });

  it('confirms inside one transaction at the version the link carries, and audits the change', async () => {
    const m = mail();
    inTransaction();
    const consume = vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: ID, email: 'new@e.test', credentialVersion: 3 });
    const find = vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    const change = vi.spyOn(userRepository, 'changeEmail').mockResolvedValue({});
    vi.spyOn(credentials, 'endSessionsAndLinks').mockResolvedValue();
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    await expect(emailChange.confirmEmailChange({ token: `${ID}.${SECRET}` }, { mail: m })).resolves.toEqual({ changed: true });
    expect(consume).toHaveBeenCalledWith(`${ID}.${SECRET}`, 'change_email', { session: S });
    expect(find).toHaveBeenCalledWith(ID, { session: S });
    expect(change).toHaveBeenCalledWith(ID, 3, 'new@e.test', { session: S });
    expect(record).toHaveBeenCalledWith(null, ID, 'auth.email_changed', { targetType: 'User', targetId: ID });
  });

  it('refuses to confirm when the person is gone or the version moved on, and tells nobody', async () => {
    const m = mail();
    inTransaction();
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: ID, email: 'new@e.test', credentialVersion: 3 });
    vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(null);
    const change = vi.spyOn(userRepository, 'changeEmail').mockResolvedValue(null);
    await expect(emailChange.confirmEmailChange({ token: `${ID}.${SECRET}` }, { mail: m })).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN' });
    expect(change).not.toHaveBeenCalled(); // the missing person stops it before the write
    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    const error = await emailChange.confirmEmailChange({ token: `${ID}.${SECRET}` }, { mail: m }).catch((e) => e);
    expect(error).toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN' });
    expect(error.message.length).toBeGreaterThan(0);
    expect(m.sendEmailChangedNotice).not.toHaveBeenCalled();
  });

  it('treats a link from before the version existed as version 0', async () => {
    inTransaction();
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: ID, email: 'new@e.test' });
    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    const change = vi.spyOn(userRepository, 'changeEmail').mockResolvedValue({});
    vi.spyOn(credentials, 'endSessionsAndLinks').mockResolvedValue();
    vi.spyOn(auditService, 'record').mockResolvedValue();
    await emailChange.confirmEmailChange({ token: `${ID}.${SECRET}` }, { mail: mail() });
    expect(change).toHaveBeenCalledWith(ID, 0, 'new@e.test', { session: S });
  });
});
