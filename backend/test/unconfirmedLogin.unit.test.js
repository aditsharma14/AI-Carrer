import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const identityService = require('../src/modules/identity/identity.service');
const userRepository = require('../src/modules/identity/user.repository');
const passwordHash = require('../src/modules/identity/passwordHash');
const accountRecovery = require('../src/modules/identity/accountRecovery.service');
const accountTokenService = require('../src/modules/identity/accountToken.service');
const accountMail = require('../src/modules/identity/accountMail');
const emailTemplates = require('../src/lib/emailTemplates');
const transaction = require('../src/lib/transaction');
const auditService = require('../src/modules/audit/audit.service');

// ADR 0047: with real email connected an unconfirmed address is refused like a wrong password (the database-level proof is
// test/integration/unconfirmedSignIn.test.js); these are the same rules without a database.
describe('sign-in and the sign-up mail, with real email connected or not', () => {
  const provider = env.email.provider;
  afterEach(() => {
    env.email.provider = provider;
    vi.restoreAllMocks();
  });
  const user = (verified) => ({ _id: 'u1', email: 'a@b.test', name: 'Ada', passwordHash: 'h', emailVerifiedAt: verified ? new Date() : null });
  const refusal = async (found, matches) => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(found);
    vi.spyOn(passwordHash, 'compare').mockResolvedValue(matches);
    return identityService.login({ email: 'a@b.test', password: 'p' }).then(() => null, (e) => e);
  };

  it('with real email: unconfirmed + right password, confirmed + wrong password and an unknown address are the same refusal', async () => {
    env.email.provider = 'smtp';
    const a = await refusal(user(false), true);
    const b = await refusal(user(true), false);
    const c = await refusal(null, false);
    for (const e of [a, b, c]) expect(e).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
    expect(new Set([a, b, c].map((e) => e.message)).size).toBe(1);
    expect(a.message).toMatch(/not confirmed yet/i);
  });

  it('with email off: an unconfirmed account with the right password gets past the check (there is nobody to confirm), and the words are the old ones', async () => {
    env.email.provider = 'dev';
    const wrong = await refusal(user(true), false);
    expect(wrong.message).toBe('Invalid email or password');
    vi.restoreAllMocks();
    // the unconfirmed-and-right case goes on to start a session (the session write is faked: there is no database here)
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(user(false));
    vi.spyOn(passwordHash, 'compare').mockResolvedValue(true);
    vi.spyOn(transaction, 'run').mockResolvedValue({ accessToken: 'a', refreshToken: 'r' });
    vi.spyOn(auditService, 'record').mockResolvedValue(undefined);
    const signedIn = await identityService.login({ email: 'a@b.test', password: 'p' });
    expect(signedIn.accessToken).toBe('a');
  });

  it('the sign-up mail is a password-choice link that lasts the verification time, and a failure to send it is not an error', async () => {
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue('tok');
    vi.spyOn(userRepository, 'findById').mockResolvedValue({ _id: 'u1', credentialVersion: 3 });
    const sent = vi.fn().mockResolvedValue(true);
    await accountRecovery.sendConfirmAddressFor({ _id: 'u1', email: 'a@b.test', name: 'Ada' }, { mail: { sendConfirmAddressEmail: sent } });
    expect(issue).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'reset_password', ttlMs: env.accountTokens.verifyTtlMs }));
    expect(sent).toHaveBeenCalledWith({ to: 'a@b.test', name: 'Ada', token: 'tok' });
    // the user vanished between the insert and the mail: still a token, still no throw
    userRepository.findById.mockResolvedValue(null);
    await accountRecovery.sendConfirmAddressFor({ _id: 'u1', email: 'a@b.test', name: 'Ada' }, { mail: { sendConfirmAddressEmail: sent } });
    expect(issue).toHaveBeenLastCalledWith(expect.objectContaining({ credentialVersion: 0 }));
    issue.mockRejectedValue(new Error('redis down'));
    await expect(accountRecovery.sendConfirmAddressFor({ _id: 'u1', email: 'a@b.test', name: 'Ada' }, { mail: { sendConfirmAddressEmail: sent } })).resolves.toBeUndefined();
  });

  it('the mail says to confirm AND choose a password, links to the reset page, and is queued like the other account mails', async () => {
    const queued = [];
    await accountMail.sendConfirmAddressEmail({ to: 'a@b.test', name: 'Ada', token: 't k' }, { enqueue: async (d) => queued.push(d) });
    expect(queued[0].subject).toBe('Confirm your email address');
    expect(queued[0].text).toMatch(/choose your password/i);
    expect(queued[0].text).toContain('/reset-password#token=t%20k');
    expect(queued[0].html).toMatch(/choose your password/i);
    expect(emailTemplates.confirmAddress({ link: 'x', hours: 24 }).text).toMatch(/Hi there/);
  });
});
