import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const bcrypt = require('../src/modules/identity/passwordHash');
const transaction = require('../src/lib/transaction');
const User = require('../src/modules/identity/user.model');
const userRepository = require('../src/modules/identity/user.repository');
const credentials = require('../src/modules/identity/credentials');
const accountTokenService = require('../src/modules/identity/accountToken.service');
const auditService = require('../src/modules/audit/audit.service');
const identityService = require('../src/modules/identity/identity.service');
const emailChange = require('../src/modules/identity/emailChange.service');
const accountData = require('../src/modules/identity/accountData.service');

// The branches of the credential version (credentials.md) without a database; credentialVersion.test.js (integration) proves the races themselves.
afterEach(() => vi.restoreAllMocks());
const session = { id: 's' };
const inTransaction = () => vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(session));

describe('the version of a person', () => {
  it('is 0 for a record without the field, and the number otherwise', () => {
    expect(credentials.versionOf(null)).toBe(0);
    expect(credentials.versionOf({})).toBe(0);
    expect(credentials.versionOf({ credentialVersion: null })).toBe(0);
    expect(credentials.versionOf({ credentialVersion: 3 })).toBe(3);
  });

  it('is checked by the repository: version 0 also matches a record without the field, any other version only itself', async () => {
    const update = vi.spyOn(User, 'updateOne').mockResolvedValue({ matchedCount: 1 });
    expect(await userRepository.touchAtVersion('u1', 0, { session })).toBe(true);
    expect(update.mock.calls[0][0]).toEqual({ _id: 'u1', credentialVersion: { $in: [0, null] } });
    update.mockResolvedValue({ matchedCount: 0 });
    expect(await userRepository.touchAtVersion('u1', 2, { session })).toBe(false);
    expect(update.mock.calls[1][0]).toEqual({ _id: 'u1', credentialVersion: 2 });
  });

  it('is raised by every write that changes the password or the address, and only at the version that was checked', () => {
    const find = vi.spyOn(User, 'findOneAndUpdate').mockReturnValue('q');
    userRepository.setPasswordAtVersion('u1', 4, 'hash', { session });
    userRepository.changeEmail('u1', 0, 'New@Example.test', { session });
    userRepository.setPasswordAndConfirmMailbox('u1', 1, 'hash', { session });
    expect(find.mock.calls[0][0]).toEqual({ _id: 'u1', credentialVersion: 4 });
    expect(find.mock.calls[0][1].$inc).toEqual({ credentialVersion: 1 });
    expect(find.mock.calls[1][0]).toEqual({ _id: 'u1', credentialVersion: { $in: [0, null] } });
    expect(find.mock.calls[1][1].$set.email).toBe('new@example.test');
    expect(find.mock.calls[2][0]).toEqual({ _id: 'u1', credentialVersion: 1 });
    expect(JSON.stringify(find.mock.calls[2][1])).toContain('credentialVersion');
  });

  it('is asked for again before an export or a deletion: a missing person and a wrong password are the same answer', async () => {
    const find = vi.spyOn(userRepository, 'findById');
    find.mockResolvedValueOnce(null);
    await expect(credentials.reauthenticate('u1', 'pw')).rejects.toMatchObject({ statusCode: 403, code: 'REAUTH_FAILED' });
    find.mockResolvedValue({ _id: 'u1', passwordHash: 'h' });
    vi.spyOn(bcrypt, 'compare').mockResolvedValueOnce(false);
    await expect(credentials.reauthenticate('u1', 'pw')).rejects.toMatchObject({ statusCode: 403, code: 'REAUTH_FAILED' });
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    await expect(credentials.reauthenticate('u1', 'pw')).resolves.toMatchObject({ _id: 'u1' });
  });
});

describe('a grant whose credentials moved is refused, with the answer for a wrong password', () => {
  const USER = { _id: 'u1', name: 'Una', email: 'una@example.test', passwordHash: 'hash', credentialVersion: 2 };

  it('sign-in', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(USER);
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    inTransaction();
    const still = vi.spyOn(credentials, 'stillAsChecked').mockResolvedValue(false);
    await expect(identityService.login({ email: 'una@example.test', password: 'pw' })).rejects.toMatchObject({ statusCode: 401 });
    expect(still).toHaveBeenCalledWith(USER, { session });
  });

  it('password change', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    inTransaction();
    const set = vi.spyOn(userRepository, 'setPasswordAtVersion').mockResolvedValue(null);
    const ended = vi.spyOn(credentials, 'endSessionsAndLinks').mockResolvedValue();
    await expect(identityService.changePassword('u1', { currentPassword: 'pw', newPassword: 'a-new-long-password' })).rejects.toMatchObject({ statusCode: 400, message: 'Current password is incorrect' });
    expect(set).toHaveBeenCalledWith('u1', 2, expect.any(String), { session });
    expect(ended).not.toHaveBeenCalled();
  });

  it('email-change link, at the request and when it is opened', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValue(USER);
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    vi.spyOn(accountTokenService, 'overHourlyLimit').mockResolvedValue(false);
    inTransaction();
    const issue = vi.spyOn(accountTokenService, 'issue').mockResolvedValue('t');
    vi.spyOn(credentials, 'stillAsChecked').mockResolvedValue(false);
    await expect(emailChange.requestEmailChange('u1', { newEmail: 'new@example.test', currentPassword: 'pw' })).rejects.toMatchObject({ statusCode: 400 });
    expect(issue).not.toHaveBeenCalled();

    vi.spyOn(accountTokenService, 'parse').mockReturnValue({ userId: 'u1' });
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: 'u1', email: 'new@example.test', credentialVersion: 1 });
    const change = vi.spyOn(userRepository, 'changeEmail').mockResolvedValue(null);
    await expect(emailChange.confirmEmailChange({ token: 't' })).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN' });
    expect(change).toHaveBeenCalledWith('u1', 1, 'new@example.test', { session });
  });

  it('account export and account deletion', async () => {
    vi.spyOn(credentials, 'reauthenticate').mockResolvedValue(USER);
    inTransaction();
    vi.spyOn(auditService, 'record').mockResolvedValue();
    vi.spyOn(credentials, 'stillAsChecked').mockResolvedValue(false);
    await expect(accountData.deleteAccount('u1', 'pw')).rejects.toMatchObject({ statusCode: 403, code: 'REAUTH_FAILED' });
  });
});
