import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const jwt = require('jsonwebtoken');
const env = require('../src/config/env');
const logger = require('../src/config/logger');
const transaction = require('../src/lib/transaction');
const bcrypt = require('../src/modules/identity/passwordHash');
const userRepository = require('../src/modules/identity/user.repository');
const sessionRepository = require('../src/modules/identity/session.repository');
const organizationRepository = require('../src/modules/identity/organization.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const credentials = require('../src/modules/identity/credentials');
const accountRecovery = require('../src/modules/identity/accountRecovery.service');
const orgInviteService = require('../src/modules/identity/orgInvite.service');
const auditService = require('../src/modules/audit/audit.service');
const service = require('../src/modules/identity/identity.service');

// The sign-in, refresh, sign-up and password code with no database: the repositories are replaced, so each test says what the code asked
// of them. What the mutation run found nobody checking: that every write carries its transaction, that a refresh token that is not the
// session's current one ends the whole family, and what each refusal says.
const S = { id: 'session' };
const SID = '0123456789abcdef01234567';
const user = (extra = {}) => ({ _id: 'u1', name: 'Ada', email: 'a@b.test', passwordHash: 'stored-hash', emailVerifiedAt: new Date(), lastOrgId: null, credentialVersion: 2, ...extra });
const refreshToken = (payload, opts = {}) => jwt.sign(payload, env.jwt.refreshSecret, { algorithm: 'HS256', expiresIn: '5m', ...opts });
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
let record;
const provider = env.email.provider;

beforeEach(() => {
  env.email.provider = 'dev';
  vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(S));
  record = vi.spyOn(auditService, 'record').mockResolvedValue();
});
afterEach(() => {
  env.email.provider = provider;
  vi.restoreAllMocks();
});

describe('signing in', () => {
  it('uses one answer for a wrong password and an unknown address, and for a credential changed between the check and the write', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(user());
    const compare = vi.spyOn(bcrypt, 'compare').mockResolvedValue(false);
    const wrong = await service.login({ email: 'a@b.test', password: 'p' }).catch((e) => e);
    userRepository.findByEmail.mockResolvedValue(null);
    const unknown = await service.login({ email: 'x@b.test', password: 'p' }).catch((e) => e);
    expect([wrong.statusCode, wrong.message]).toEqual([401, 'Invalid email or password']);
    expect([unknown.statusCode, unknown.message]).toEqual([401, 'Invalid email or password']);
    expect(compare.mock.calls[1][1]).toMatch(/^\$2b\$12\$/); // an unknown address is compared against a real hash all the same
    userRepository.findByEmail.mockResolvedValue(user());
    compare.mockResolvedValue(true);
    vi.spyOn(credentials, 'stillAsChecked').mockResolvedValue(false);
    const create = vi.spyOn(sessionRepository, 'create').mockResolvedValue();
    const changed = await service.login({ email: 'a@b.test', password: 'p' }).catch((e) => e);
    expect([changed.statusCode, changed.message]).toEqual([401, 'Invalid email or password']);
    expect(create).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('starts the session inside the transaction, after checking the credentials in it, and audits with the device label', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(user());
    const compare = vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    const still = vi.spyOn(credentials, 'stillAsChecked').mockResolvedValue(true);
    const create = vi.spyOn(sessionRepository, 'create').mockResolvedValue();
    const gone = () => false;
    const out = await service.login({ email: 'a@b.test', password: 'p' }, { deviceLabel: 'Pixel', returningDevice: true, gone });
    expect(compare).toHaveBeenCalledWith('p', 'stored-hash', { returning: true, gone });
    expect(still).toHaveBeenCalledWith(expect.objectContaining({ _id: 'u1' }), { session: S });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', deviceLabel: 'Pixel' }), { session: S });
    expect(out).toMatchObject({ user: { id: 'u1', email: 'a@b.test', emailVerified: true }, accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(record).toHaveBeenCalledWith(null, 'u1', 'auth.login', { targetType: 'User', targetId: 'u1', metadata: { deviceLabel: 'Pixel' } });
  });
});

describe('refreshing', () => {
  const stored = (token, extra = {}) => ({ _id: SID, userId: 'u1', familyId: 'fam1', tokenHash: hash(token), revokedAt: null, ...extra });

  it('says what is wrong, in words that cannot be mistaken for each other, and reads no session for a token that does not verify', async () => {
    const find = vi.spyOn(sessionRepository, 'findById');
    await expect(service.refreshTokens('')).rejects.toMatchObject({ statusCode: 401, message: 'Missing refresh token' });
    await expect(service.refreshTokens('junk')).rejects.toMatchObject({ statusCode: 401, message: 'Invalid or expired refresh token' });
    await expect(service.refreshTokens(refreshToken({ sub: 'u1', sid: SID }, { algorithm: 'HS512' }))).rejects.toMatchObject({ message: 'Invalid or expired refresh token' });
    await expect(service.refreshTokens(refreshToken({ sub: 'u1' }))).rejects.toMatchObject({ statusCode: 401, message: 'Please sign in again' });
    expect(find).not.toHaveBeenCalled();
  });

  it('refuses a session that is missing, ended, or another person\'s, without revoking anything', async () => {
    const token = refreshToken({ sub: 'u1', sid: SID });
    const revoke = vi.spyOn(sessionRepository, 'revokeFamily').mockResolvedValue();
    for (const row of [null, stored(token, { revokedAt: new Date() }), stored(token, { userId: 'u2' })]) {
      vi.spyOn(sessionRepository, 'findById').mockResolvedValue(row);
      await expect(service.refreshTokens(token)).rejects.toMatchObject({ statusCode: 401, message: 'Refresh token has been revoked' });
    }
    expect(revoke).not.toHaveBeenCalled();
  });

  it('rotates a current token: the new one is stored as a hash, the old hash is what must match, and the person must still exist', async () => {
    const token = refreshToken({ sub: 'u1', sid: SID });
    vi.spyOn(sessionRepository, 'findById').mockResolvedValue(stored(token));
    vi.spyOn(userRepository, 'findById').mockResolvedValue(user());
    const rotate = vi.spyOn(sessionRepository, 'rotate').mockResolvedValue({ _id: SID });
    const out = await service.refreshTokens(token);
    expect(rotate).toHaveBeenCalledWith(SID, hash(token), hash(out.refreshToken), expect.any(Date));
    expect(out.refreshToken).not.toBe(token);
    expect(jwt.verify(out.accessToken, env.jwt.accessSecret)).toMatchObject({ sub: 'u1', sid: SID });
    userRepository.findById.mockResolvedValue(null);
    await expect(service.refreshTokens(token)).rejects.toMatchObject({ statusCode: 401, message: 'Refresh token has been revoked' });
    expect(rotate).toHaveBeenCalledTimes(1);
  });

  it('revokes the whole family, and says so in the log, when the token is not the session\'s current one: it is not rotated', async () => {
    const token = refreshToken({ sub: 'u1', sid: SID });
    vi.spyOn(sessionRepository, 'findById').mockResolvedValue(stored('an older token'));
    const revoke = vi.spyOn(sessionRepository, 'revokeFamily').mockResolvedValue();
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const rotate = vi.spyOn(sessionRepository, 'rotate');
    const findUser = vi.spyOn(userRepository, 'findById');
    await expect(service.refreshTokens(token)).rejects.toMatchObject({ statusCode: 401, message: 'Refresh token has been revoked' });
    expect(revoke).toHaveBeenCalledWith('fam1');
    expect(warn).toHaveBeenCalledWith('refresh token was reused after rotation; the whole session family was revoked', { userId: 'u1', familyId: 'fam1' });
    expect(rotate).not.toHaveBeenCalled();
    expect(findUser).not.toHaveBeenCalled();
  });

  it('revokes the whole family too when it loses the race to rotate', async () => {
    const token = refreshToken({ sub: 'u1', sid: SID });
    vi.spyOn(sessionRepository, 'findById').mockResolvedValue(stored(token));
    vi.spyOn(userRepository, 'findById').mockResolvedValue(user());
    vi.spyOn(sessionRepository, 'rotate').mockResolvedValue(null);
    const revoke = vi.spyOn(sessionRepository, 'revokeFamily').mockResolvedValue();
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    await expect(service.refreshTokens(token)).rejects.toMatchObject({ statusCode: 401, message: 'Refresh token has been revoked' });
    expect(revoke).toHaveBeenCalledWith('fam1');
    expect(warn).toHaveBeenCalledWith('refresh token was presented twice at once; the whole session family was revoked', { userId: 'u1', familyId: 'fam1' });
  });
});

describe('signing out', () => {
  it('ends only this session, and nothing when there is none', async () => {
    const one = vi.spyOn(sessionRepository, 'revokeOne').mockResolvedValue();
    await service.logout('u1', SID);
    expect(one).toHaveBeenCalledWith(SID, 'u1');
    one.mockClear();
    await service.logout('u1', undefined);
    expect(one).not.toHaveBeenCalled();
  });

  it('ends every session and audits it', async () => {
    const all = vi.spyOn(sessionRepository, 'revokeAllForUser').mockResolvedValue();
    await service.logoutEverywhere('u1');
    expect(all).toHaveBeenCalledWith('u1');
    expect(record).toHaveBeenCalledWith(null, 'u1', 'auth.logout_everywhere', { targetType: 'User', targetId: 'u1' });
  });
});

describe('the profile and the password', () => {
  it('shows the person, or is a 404', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValueOnce(user({ lastOrgId: 'o1' }));
    await expect(service.getMe('u1')).resolves.toEqual({ id: 'u1', name: 'Ada', email: 'a@b.test', emailVerified: true, lastOrgId: 'o1' });
    userRepository.findById.mockResolvedValueOnce(null);
    await expect(service.getMe('u1')).rejects.toMatchObject({ statusCode: 404, message: 'User not found' });
  });

  it('changes only what was sent, and only to an organization the person is an active member of', async () => {
    const update = vi.spyOn(userRepository, 'updateById').mockResolvedValue(user());
    const member = vi.spyOn(membershipRepository, 'findActiveByOrgAndUser').mockResolvedValue(null);
    await expect(service.updateProfile('u1', { lastOrgId: 'o9' })).rejects.toMatchObject({ statusCode: 400, message: 'You are not a member of that organization' });
    expect(member).toHaveBeenCalledWith('o9', 'u1');
    expect(update).not.toHaveBeenCalled();
    member.mockResolvedValue({ role: 'viewer' });
    await service.updateProfile('u1', { lastOrgId: 'o9' });
    expect(update).toHaveBeenLastCalledWith('u1', { lastOrgId: 'o9' });
    await service.updateProfile('u1', { name: 'New' });
    expect(update).toHaveBeenLastCalledWith('u1', { name: 'New' });
    await service.updateProfile('u1', { name: '' });
    expect(update).toHaveBeenLastCalledWith('u1', { name: '' });
    await service.updateProfile('u1', {});
    expect(update).toHaveBeenLastCalledWith('u1', {});
    expect(member).toHaveBeenCalledTimes(2); // the refused one and the allowed one; the calls without lastOrgId do not ask
  });

  it('changes the password only for the person who knows the current one, ends every session and link in the same transaction, and audits', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValue(user());
    const compare = vi.spyOn(bcrypt, 'compare').mockResolvedValue(false);
    const set = vi.spyOn(userRepository, 'setPasswordAtVersion').mockResolvedValue({ _id: 'u1' });
    const end = vi.spyOn(credentials, 'endSessionsAndLinks').mockResolvedValue();
    await expect(service.changePassword('u1', { currentPassword: 'old', newPassword: 'new-pass-1' })).rejects.toMatchObject({ statusCode: 400, message: 'Current password is incorrect' });
    expect(set).not.toHaveBeenCalled();
    compare.mockResolvedValue(true);
    vi.spyOn(bcrypt, 'hash').mockResolvedValue('new-hash');
    await service.changePassword('u1', { currentPassword: 'old', newPassword: 'new-pass-1' });
    expect(compare).toHaveBeenLastCalledWith('old', 'stored-hash');
    expect(set).toHaveBeenCalledWith('u1', credentials.versionOf(user()), 'new-hash', { session: S });
    expect(end).toHaveBeenCalledWith('u1', { session: S });
    expect(record).toHaveBeenCalledWith(null, 'u1', 'auth.password_changed', { targetType: 'User', targetId: 'u1' });
  });

  it('is refused, with nothing ended, when the credentials changed since they were read', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValue(user());
    vi.spyOn(bcrypt, 'compare').mockResolvedValue(true);
    vi.spyOn(bcrypt, 'hash').mockResolvedValue('new-hash');
    vi.spyOn(userRepository, 'setPasswordAtVersion').mockResolvedValue(null);
    const end = vi.spyOn(credentials, 'endSessionsAndLinks').mockResolvedValue();
    await expect(service.changePassword('u1', { currentPassword: 'old', newPassword: 'new-pass-1' })).rejects.toMatchObject({ statusCode: 400, message: 'Current password is incorrect' });
    expect(end).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('signing up', () => {
  const body = { name: 'Ada', email: 'a@b.test', password: 'a-long-password', organizationName: 'Acme', role: 'org_admin' };
  const writes = () => {
    vi.spyOn(bcrypt, 'hash').mockResolvedValue('the-hash');
    vi.spyOn(userRepository, 'existsByEmail').mockResolvedValue(false);
    const createUser = vi.spyOn(userRepository, 'create').mockResolvedValue(user({ _id: 'new1', emailVerifiedAt: null }));
    const createOrg = vi.spyOn(organizationRepository, 'create').mockResolvedValue({ _id: 'org1' });
    const createMember = vi.spyOn(membershipRepository, 'create').mockResolvedValue();
    const createSession = vi.spyOn(sessionRepository, 'create').mockResolvedValue();
    vi.spyOn(accountRecovery, 'sendVerificationFor').mockResolvedValue();
    vi.spyOn(accountRecovery, 'sendConfirmAddressFor').mockResolvedValue();
    return { createUser, createOrg, createMember, createSession };
  };

  it('with email off: creates the person, the organization, the membership and the session in one transaction, signs them in, audits, and asks for verification', async () => {
    const w = writes();
    const gone = () => false;
    const out = await service.signup(body, { gone });
    expect(bcrypt.hash).toHaveBeenCalledWith('a-long-password', expect.any(Number), { gone });
    expect(w.createUser).toHaveBeenCalledWith({ name: 'Ada', email: 'a@b.test', passwordHash: 'the-hash' }, { session: S });
    expect(w.createOrg).toHaveBeenCalledWith({ name: 'Acme' }, { session: S });
    expect(w.createMember).toHaveBeenCalledWith({ orgId: 'org1', userId: 'new1', role: 'org_admin' }, { session: S });
    expect(w.createSession).toHaveBeenCalledWith(expect.objectContaining({ userId: 'new1' }), { session: S });
    expect(out).toMatchObject({ user: { id: 'new1' }, accessToken: expect.any(String), refreshToken: expect.any(String) });
    expect(out).not.toHaveProperty('joinedOrgId');
    expect(record).toHaveBeenCalledWith(null, 'new1', 'auth.signup', { targetType: 'User', targetId: 'new1' });
    expect(accountRecovery.sendVerificationFor).toHaveBeenCalledTimes(1);
    expect(accountRecovery.sendConfirmAddressFor).not.toHaveBeenCalled();
  });

  it('with email off: a known address is a 409 and nobody is told', async () => {
    const w = writes();
    userRepository.existsByEmail.mockResolvedValue(true);
    const notice = vi.spyOn(accountRecovery, 'noticeKnownAddress').mockResolvedValue();
    await expect(service.signup(body)).rejects.toMatchObject({ statusCode: 409, message: 'We could not create an account with these details. If you already have an account, sign in instead.' });
    expect(notice).not.toHaveBeenCalled();
    expect(w.createUser).not.toHaveBeenCalled();
  });

  it('with real email: a new and a known address both get "pending" and no session; the owner of a known one is told, the new one is mailed a link to choose the password', async () => {
    env.email.provider = 'smtp';
    const w = writes();
    const notice = vi.spyOn(accountRecovery, 'noticeKnownAddress').mockResolvedValue();
    await expect(service.signup(body)).resolves.toEqual({ pending: true });
    expect(w.createSession).not.toHaveBeenCalled();
    expect(accountRecovery.sendConfirmAddressFor).toHaveBeenCalledTimes(1);
    expect(accountRecovery.sendVerificationFor).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
    userRepository.existsByEmail.mockResolvedValue(true);
    w.createUser.mockClear();
    await expect(service.signup(body)).resolves.toEqual({ pending: true });
    expect(notice).toHaveBeenCalledWith('a@b.test');
    expect(w.createUser).not.toHaveBeenCalled();
  });

  it('with real email: two sign-ups at once for a new address, the second hitting the duplicate key, get the same answer; any other error is still an error', async () => {
    env.email.provider = 'smtp';
    const w = writes();
    const notice = vi.spyOn(accountRecovery, 'noticeKnownAddress').mockResolvedValue();
    w.createUser.mockRejectedValue(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }));
    await expect(service.signup(body)).resolves.toEqual({ pending: true });
    expect(notice).toHaveBeenCalledWith('a@b.test');
    w.createUser.mockRejectedValue(Object.assign(new Error('other'), { code: 12 }));
    await expect(service.signup(body)).rejects.toThrow('other');
    w.createUser.mockRejectedValue(new Error('no code at all'));
    await expect(service.signup(body)).rejects.toThrow('no code at all');
    w.createUser.mockRejectedValue(Object.assign(new Error('x'), { code: 11000 }));
    env.email.provider = 'dev';
    await expect(service.signup(body)).rejects.toMatchObject({ code: 11000 }); // email off: the duplicate is not hidden
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it('with an invitation link: the address counts as verified, the person joins the inviting organization, is signed in, and is not mailed a verification', async () => {
    env.email.provider = 'smtp';
    const w = writes();
    const invitation = { inviteId: 'i1', tokenHash: 'h', orgId: 'inviting-org', role: 'viewer', invitedBy: 'u9' };
    const resolve = vi.spyOn(orgInviteService, 'resolveForSignup').mockResolvedValue(invitation);
    const join = vi.spyOn(orgInviteService, 'joinInTransaction').mockResolvedValue();
    userRepository.existsByEmail.mockResolvedValue(false);
    const out = await service.signup({ ...body, inviteToken: 'tok' });
    expect(resolve).toHaveBeenCalledWith('tok', 'a@b.test');
    expect(w.createUser).toHaveBeenCalledWith({ name: 'Ada', email: 'a@b.test', passwordHash: 'the-hash', emailVerifiedAt: expect.any(Date), lastOrgId: 'inviting-org' }, { session: S });
    expect(join).toHaveBeenCalledWith(invitation, 'new1', { session: S });
    expect(out).toMatchObject({ joinedOrgId: 'inviting-org', accessToken: expect.any(String) });
    expect(accountRecovery.sendConfirmAddressFor).not.toHaveBeenCalled();
    expect(accountRecovery.sendVerificationFor).not.toHaveBeenCalled();
    userRepository.existsByEmail.mockResolvedValue(true);
    await expect(service.signup({ ...body, inviteToken: 'tok' })).rejects.toMatchObject({ statusCode: 409 }); // a known address with a link is still a 409
  });
});
