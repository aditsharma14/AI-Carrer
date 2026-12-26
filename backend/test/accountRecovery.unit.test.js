import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const logger = require('../src/config/logger');
const transaction = require('../src/lib/transaction');
const bcrypt = require('../src/modules/identity/passwordHash');
const userRepository = require('../src/modules/identity/user.repository');
const credentials = require('../src/modules/identity/credentials');
const accountTokenService = require('../src/modules/identity/accountToken.service');
const orgInviteService = require('../src/modules/identity/orgInvite.service');
const auditService = require('../src/modules/audit/audit.service');
const redis = require('../src/config/redis');
const recovery = require('../src/modules/identity/accountRecovery.service');

// Password reset, address verification and the notices, with no database or mail: the repositories are replaced and the mail is injected,
// so each test says what the code asked of them. The database-level proofs are in test/integration/passwordReset.test.js and friends.
const S = { id: 'session' };
const user = (extra = {}) => ({ _id: 'u1', email: 'a@b.test', name: 'Ada', emailVerifiedAt: null, credentialVersion: 3, ...extra });
const TOKEN = `${'0123456789abcdef01234567'}.${'A'.repeat(43)}`;
let record;
let mail;

beforeEach(() => {
  env.accountTokens.responseFloorMs = 0;
  mail = { sendPasswordResetEmail: vi.fn().mockResolvedValue(), sendPasswordChangedEmail: vi.fn().mockResolvedValue(), sendVerificationEmail: vi.fn().mockResolvedValue(), sendConfirmAddressEmail: vi.fn().mockResolvedValue(), sendAlreadyRegisteredEmail: vi.fn().mockResolvedValue() };
  vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(S));
  record = vi.spyOn(auditService, 'record').mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());

describe('asking for a reset link', () => {
  it('mails a link bound to the credential version, and audits it', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(user());
    vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValue(false);
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue('tok');
    await recovery.requestPasswordReset('a@b.test', { mail });
    expect(issue).toHaveBeenCalledWith({ userId: 'u1', purpose: 'reset_password', credentialVersion: credentials.versionOf(user()) });
    expect(mail.sendPasswordResetEmail).toHaveBeenCalledWith({ to: 'a@b.test', name: 'Ada', token: 'tok' });
    expect(record).toHaveBeenCalledWith(null, 'u1', 'auth.password_reset_requested', { targetType: 'User', targetId: 'u1' });
  });

  it('does nothing visible for an unknown address, or one over its hourly limit (which is logged without the address), and never throws', async () => {
    const find = vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    const limit = vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValue(true);
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    await expect(recovery.requestPasswordReset('x@b.test', { mail })).resolves.toBeUndefined();
    expect(limit).not.toHaveBeenCalled();
    find.mockResolvedValue(user());
    await expect(recovery.requestPasswordReset('a@b.test', { mail })).resolves.toBeUndefined();
    expect(limit).toHaveBeenCalledWith('u1', 'reset_password');
    expect(warn).toHaveBeenCalledWith('password reset not sent: hourly limit reached', { userId: 'u1' });
    expect(mail.sendPasswordResetEmail).not.toHaveBeenCalled();
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    find.mockRejectedValue(new Error('db down'));
    await expect(recovery.requestPasswordReset('a@b.test', { mail })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('password reset request failed', { error: 'db down' });
  });
});

describe('spending a reset link', () => {
  const ready = () => {
    vi.spyOn(bcrypt, 'hash').mockResolvedValue('new-hash');
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: 'u1', credentialVersion: 3 });
    const set = vi.spyOn(userRepository, 'setPasswordAndConfirmMailbox').mockResolvedValue(user());
    const end = vi.spyOn(credentials, 'endSessionsAndLinks').mockResolvedValue();
    return { set, end };
  };

  it('is refused at once, hashing nothing, when the link is not even shaped like one', async () => {
    const hash = vi.spyOn(bcrypt, 'hash');
    await expect(recovery.resetPassword({ token: 'junk', password: 'x' }, { mail })).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN', message: 'This link is invalid or has expired. Request a new one.' });
    expect(hash).not.toHaveBeenCalled();
  });

  it('sets the password and confirms the mailbox against the version the link was issued for, ends every session and link in the same transaction, audits, and mails the owner', async () => {
    const { set, end } = ready();
    const gone = () => false;
    await expect(recovery.resetPassword({ token: TOKEN, password: 'new-password-1' }, { mail, gone })).resolves.toEqual({ email: 'a@b.test' });
    expect(bcrypt.hash).toHaveBeenCalledWith('new-password-1', 12, { gone });
    expect(accountTokenService.consume).toHaveBeenCalledWith(TOKEN, 'reset_password', { session: S });
    expect(set).toHaveBeenCalledWith('u1', 3, 'new-hash', { session: S });
    expect(end).toHaveBeenCalledWith('u1', { session: S });
    expect(record).toHaveBeenCalledWith(null, 'u1', 'auth.password_reset', { targetType: 'User', targetId: 'u1' });
    expect(mail.sendPasswordChangedEmail).toHaveBeenCalledWith({ to: 'a@b.test', name: 'Ada' });
  });

  it('treats a link issued before credential versions as version 0', async () => {
    const { set } = ready();
    accountTokenService.consume.mockResolvedValue({ userId: 'u1' });
    await recovery.resetPassword({ token: TOKEN, password: 'new-password-1' }, { mail });
    expect(set).toHaveBeenCalledWith('u1', 0, 'new-hash', { session: S });
  });

  it('is the same refusal, with nothing ended, mailed or audited, for a link already spent and for credentials that changed since it was issued', async () => {
    const { set, end } = ready();
    accountTokenService.consume.mockResolvedValue(null);
    await expect(recovery.resetPassword({ token: TOKEN, password: 'new-password-1' }, { mail })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    expect(set).not.toHaveBeenCalled();
    accountTokenService.consume.mockResolvedValue({ userId: 'u1', credentialVersion: 3 });
    set.mockResolvedValue(null);
    await expect(recovery.resetPassword({ token: TOKEN, password: 'new-password-1' }, { mail })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    expect(end).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(mail.sendPasswordChangedEmail).not.toHaveBeenCalled();
  });
});

describe('verifying an address', () => {
  it('asks a signed-in person for a link to their own address, unless it is verified already or one was sent in the last hour', async () => {
    const find = vi.spyOn(userRepository, 'findById').mockResolvedValue(null);
    await expect(recovery.requestEmailVerification('u1', { mail })).rejects.toMatchObject({ statusCode: 404, message: 'User not found' });
    find.mockResolvedValue(user({ emailVerifiedAt: new Date() }));
    await expect(recovery.requestEmailVerification('u1', { mail })).resolves.toEqual({ alreadyVerified: true });
    find.mockResolvedValue(user());
    const limit = vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValue(true);
    await expect(recovery.requestEmailVerification('u1', { mail })).rejects.toMatchObject({ statusCode: 429, message: 'A verification email was sent recently. Check your inbox, or try again in an hour.' });
    expect(limit).toHaveBeenCalledWith('u1', 'verify_email');
    limit.mockResolvedValue(false);
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue('tok');
    await expect(recovery.requestEmailVerification('u1', { mail })).resolves.toEqual({ alreadyVerified: false });
    expect(issue).toHaveBeenCalledWith({ userId: 'u1', purpose: 'verify_email', email: 'a@b.test' });
    expect(mail.sendVerificationEmail).toHaveBeenCalledWith({ to: 'a@b.test', name: 'Ada', token: 'tok' });
  });

  it('marks the address the link was sent to as verified, audits, and hands over the invitations sent to it', async () => {
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: 'u1', email: 'a@b.test' });
    const mark = vi.spyOn(userRepository, 'markEmailVerified').mockResolvedValue(user());
    const hand = vi.spyOn(orgInviteService, 'handOverPending').mockResolvedValue();
    await expect(recovery.verifyEmail({ token: TOKEN })).resolves.toEqual({ verified: true });
    expect(accountTokenService.consume).toHaveBeenCalledWith(TOKEN, 'verify_email');
    expect(mark).toHaveBeenCalledWith('u1', 'a@b.test');
    expect(record).toHaveBeenCalledWith(null, 'u1', 'auth.email_verified', { targetType: 'User', targetId: 'u1' });
    expect(hand).toHaveBeenCalledWith(expect.objectContaining({ _id: 'u1' }));
  });

  it('is still verified when the hand-over of invitations fails, and says so in the log', async () => {
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: 'u1', email: 'a@b.test' });
    vi.spyOn(userRepository, 'markEmailVerified').mockResolvedValue(user());
    vi.spyOn(orgInviteService, 'handOverPending').mockRejectedValue(new Error('boom'));
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    await expect(recovery.verifyEmail({ token: TOKEN })).resolves.toEqual({ verified: true });
    expect(error).toHaveBeenCalledWith('invitations were not handed over after verification', { userId: 'u1', error: 'boom' });
  });

  it('refuses a link that is spent, or has no address (a reset link is not a verification link)', async () => {
    const consume = vi.spyOn(accountTokenService, 'consume').mockResolvedValue(null);
    await expect(recovery.verifyEmail({ token: TOKEN })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    consume.mockResolvedValue({ userId: 'u1' });
    await expect(recovery.verifyEmail({ token: TOKEN })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    expect(record).not.toHaveBeenCalled();
  });

  it('is verified, quietly, when another link verified the same address first, and refused when the address has changed since', async () => {
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: 'u1', email: 'a@b.test' });
    vi.spyOn(userRepository, 'markEmailVerified').mockResolvedValue(null);
    const find = vi.spyOn(userRepository, 'findById').mockResolvedValue(user({ emailVerifiedAt: new Date() }));
    const hand = vi.spyOn(orgInviteService, 'handOverPending').mockResolvedValue();
    await expect(recovery.verifyEmail({ token: TOKEN })).resolves.toEqual({ verified: true });
    find.mockResolvedValue(user({ emailVerifiedAt: new Date(), email: 'new@b.test' }));
    await expect(recovery.verifyEmail({ token: TOKEN })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    find.mockResolvedValue(user({ emailVerifiedAt: null }));
    await expect(recovery.verifyEmail({ token: TOKEN })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    find.mockResolvedValue(null);
    await expect(recovery.verifyEmail({ token: TOKEN })).rejects.toMatchObject({ code: 'INVALID_TOKEN' });
    expect(hand).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('the mails sent at sign-up', () => {
  it('a known address: the owner is told once an hour, under a key made from a hash of the stored address', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(user());
    const set = vi.spyOn(redis.cacheConnection, 'set').mockResolvedValue('OK');
    await recovery.noticeKnownAddress('A@B.test', { mail });
    expect(set).toHaveBeenCalledWith(`signup-notice:${crypto.createHash('sha256').update('a@b.test').digest('hex')}`, '1', 'EX', 3600, 'NX');
    expect(mail.sendAlreadyRegisteredEmail).toHaveBeenCalledWith({ to: 'a@b.test', name: 'Ada' });
    set.mockResolvedValue(null); // the key was there: told within the hour already
    mail.sendAlreadyRegisteredEmail.mockClear();
    await recovery.noticeKnownAddress('a@b.test', { mail });
    expect(mail.sendAlreadyRegisteredEmail).not.toHaveBeenCalled();
    set.mockRejectedValue(new Error('redis down')); // Redis down: send anyway
    await recovery.noticeKnownAddress('a@b.test', { mail });
    expect(mail.sendAlreadyRegisteredEmail).toHaveBeenCalledTimes(1);
  });

  it('an unknown address sends nothing, and a failure is logged, never thrown', async () => {
    const find = vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    const set = vi.spyOn(redis.cacheConnection, 'set');
    await recovery.noticeKnownAddress('x@b.test', { mail });
    expect(set).not.toHaveBeenCalled();
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    find.mockRejectedValue(new Error('db'));
    await expect(recovery.noticeKnownAddress('x@b.test', { mail })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('known-address notice not sent', { error: 'db' });
  });

  it('the verification mail carries a verify link for the address, and a failure is logged with the person, never thrown', async () => {
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue('tok');
    await recovery.sendVerificationFor(user(), { mail });
    expect(issue).toHaveBeenCalledWith({ userId: 'u1', purpose: 'verify_email', email: 'a@b.test' });
    expect(mail.sendVerificationEmail).toHaveBeenCalledWith({ to: 'a@b.test', name: 'Ada', token: 'tok' });
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    issue.mockRejectedValue(new Error('x'));
    await expect(recovery.sendVerificationFor(user(), { mail })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('verification email not sent', { userId: 'u1', error: 'x' });
  });

  it('the confirmation mail carries a password-choice link bound to the stored credential version (0 when the person is gone), and a failure is logged', async () => {
    const find = vi.spyOn(userRepository, 'findById').mockResolvedValue(user({ credentialVersion: 5 }));
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue('tok');
    await recovery.sendConfirmAddressFor(user(), { mail });
    expect(issue).toHaveBeenCalledWith({ userId: 'u1', purpose: 'reset_password', credentialVersion: credentials.versionOf(user({ credentialVersion: 5 })), ttlMs: env.accountTokens.verifyTtlMs });
    expect(mail.sendConfirmAddressEmail).toHaveBeenCalledWith({ to: 'a@b.test', name: 'Ada', token: 'tok' });
    find.mockResolvedValue(null);
    await recovery.sendConfirmAddressFor(user(), { mail });
    expect(issue).toHaveBeenLastCalledWith(expect.objectContaining({ credentialVersion: 0 }));
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    issue.mockRejectedValue(new Error('y'));
    await expect(recovery.sendConfirmAddressFor(user(), { mail })).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith('confirmation email not sent', { userId: 'u1', error: 'y' });
  });
});
