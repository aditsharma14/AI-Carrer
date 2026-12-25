import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bcrypt = require('../src/modules/identity/passwordHash');
const transaction = require('../src/lib/transaction');
const userRepository = require('../src/modules/identity/user.repository');
const credentials = require('../src/modules/identity/credentials');
const accountTokenService = require('../src/modules/identity/accountToken.service');
const auditService = require('../src/modules/audit/audit.service');
const emailChange = require('../src/modules/identity/emailChange.service');

// Each branch of the email change (ADR 0043) without a database. emailChange.test.js (integration) proves the whole flow against real
// MongoDB, Redis and the email queue.
afterEach(() => vi.restoreAllMocks());
const USER = { _id: 'u1', name: 'Una', email: 'una@example.test', passwordHash: 'hash' };
const mail = () => ({ sendEmailChangeConfirmation: vi.fn().mockResolvedValue(true), sendEmailChangedNotice: vi.fn().mockResolvedValue(true) });
const asks = (over = {}) => ({ newEmail: ' New@Example.test ', currentPassword: 'pw', ...over });

describe('requesting a change', () => {
  it('refuses a missing user, a wrong password, the same address and a taken address, and sends nothing', async () => {
    const m = mail();
    const issue = vi.spyOn(accountTokenService, 'issue');
    vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(null);
    await expect(emailChange.requestEmailChange('u1', asks(), { mail: m })).rejects.toMatchObject({ statusCode: 404 });

    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    vi.spyOn(bcrypt, 'compare').mockResolvedValueOnce(false);
    await expect(emailChange.requestEmailChange('u1', asks(), { mail: m })).rejects.toMatchObject({ statusCode: 400, message: 'Current password is incorrect' });

    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    await expect(emailChange.requestEmailChange('u1', asks({ newEmail: 'UNA@example.test' }), { mail: m })).rejects.toMatchObject({ statusCode: 400 });

    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue({ _id: 'u2' });
    await expect(emailChange.requestEmailChange('u1', asks(), { mail: m })).rejects.toMatchObject({ statusCode: 409 });
    expect(issue).not.toHaveBeenCalled();
    expect(m.sendEmailChangeConfirmation).not.toHaveBeenCalled();
  });

  it('is 429 over the hourly cap, and otherwise sends the link to the NEW address only', async () => {
    const m = mail();
    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    vi.spyOn(auditService, 'record').mockResolvedValue();
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue('u1.secret');
    vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValueOnce(true);
    vi.spyOn(transaction, 'run').mockImplementation((fn) => fn({ id: 's' }));
    vi.spyOn(userRepository, 'touchAtVersion').mockResolvedValue(true);
    await expect(emailChange.requestEmailChange('u1', asks(), { mail: m })).rejects.toMatchObject({ statusCode: 429 });

    vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValue(false);
    await expect(emailChange.requestEmailChange('u1', asks(), { mail: m })).resolves.toEqual({ pending: true });
    expect(issue).toHaveBeenCalledWith({ userId: 'u1', purpose: 'change_email', email: 'new@example.test', credentialVersion: 0 }, { session: { id: 's' } });
    expect(m.sendEmailChangeConfirmation).toHaveBeenCalledWith({ to: 'new@example.test', name: 'Una', token: 'u1.secret' });
  });
});

describe('confirming a change', () => {
  it('a token that is spent, unknown or has no address, or whose user is gone, is a 400', async () => {
    const m = mail();
    const consume = vi.spyOn(accountTokenService, 'consume');
    consume.mockResolvedValueOnce(null);
    await expect(emailChange.confirmEmailChange({ token: 't' }, { mail: m })).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN' });
    consume.mockResolvedValueOnce({ userId: 'u1', email: null });
    await expect(emailChange.confirmEmailChange({ token: 't' }, { mail: m })).rejects.toMatchObject({ statusCode: 400 });
    consume.mockResolvedValueOnce({ userId: 'u1', email: 'new@example.test' });
    vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(null);
    await expect(emailChange.confirmEmailChange({ token: 't' }, { mail: m })).rejects.toMatchObject({ statusCode: 400 });
    expect(m.sendEmailChangedNotice).not.toHaveBeenCalled();
  });

  it('switches the address, ends every session, drops other pending changes, audits, and tells the OLD address', async () => {
    const m = mail();
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: 'u1', email: 'new@example.test' });
    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    vi.spyOn(transaction, 'run').mockImplementation((fn) => fn({ id: 's' }));
    const change = vi.spyOn(userRepository, 'changeEmail').mockResolvedValue({});
    const ended = vi.spyOn(credentials, 'endSessionsAndLinks').mockResolvedValue();
    vi.spyOn(accountTokenService, 'parse').mockReturnValue({ userId: 'u1', secret: 's' });
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    await expect(emailChange.confirmEmailChange({ token: 't' }, { mail: m })).resolves.toEqual({ changed: true });
    expect(change).toHaveBeenCalledWith('u1', 0, 'new@example.test', { session: { id: 's' } });
    expect(ended).toHaveBeenCalledWith('u1', { session: { id: 's' } });
    expect(record).toHaveBeenCalledWith(null, 'u1', 'auth.email_changed', expect.anything());
    expect(m.sendEmailChangedNotice).toHaveBeenCalledWith({ to: 'una@example.test', name: 'Una', newEmail: 'new@example.test' });
  });
});
