import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';

const require = createRequire(import.meta.url);
const env = require('../src/config/env');
const transaction = require('../src/lib/transaction');
const membershipCache = require('../src/modules/identity/membershipCache');
const userRepository = require('../src/modules/identity/user.repository');
const organizationRepository = require('../src/modules/identity/organization.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const orgInviteRepository = require('../src/modules/identity/orgInvite.repository');
const auditService = require('../src/modules/audit/audit.service');
const queues = require('../src/queue/queues');
const invites = require('../src/modules/identity/orgInvite.service');

// The invitation code with no database: the repositories are replaced, so each test says what the code asked of them. What the mutation run
// found nobody checking: the address is normalised, every write carries its transaction, an address that is not verified sees and answers
// nothing, the link's shape is checked piece by piece, and a link for another address is refused like any unusable one.
const S = { id: 'session' };
const ORG = '0123456789abcdef01234567';
const ME = 'actor1';
const SECRET = 'A'.repeat(43);
const INVALID = 'This invitation link is invalid or has expired.';
let record;

beforeEach(() => {
  vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(S));
  vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue();
  vi.spyOn(membershipRepository, 'findByOrgAndUser').mockImplementation(async (o, u) => (u === ME ? { role: 'org_admin', status: 'active' } : null));
  vi.spyOn(queues, 'enqueueJob').mockResolvedValue();
  record = vi.spyOn(auditService, 'record').mockResolvedValue();
});
afterEach(() => vi.restoreAllMocks());

describe('inviting', () => {
  it('writes an invited membership for an address that has an account, under the lock, with the typed address trimmed and lower-cased', async () => {
    const find = vi.spyOn(userRepository, 'findByEmail').mockResolvedValue({ _id: 'u2' });
    const upsert = vi.spyOn(membershipRepository, 'upsertInvited').mockResolvedValue({ _id: 'm2' });
    vi.spyOn(organizationRepository, 'findById').mockResolvedValue({ name: 'Acme' });
    vi.spyOn(userRepository, 'findById').mockResolvedValue({ name: 'Ann' });
    await invites.invite(ORG, ME, { email: '  Bob@Example.TEST ', role: 'recruiter' });
    expect(find).toHaveBeenCalledWith('bob@example.test');
    expect(membershipRepository.findByOrgAndUser).toHaveBeenCalledWith(ORG, 'u2', { session: S });
    expect(upsert).toHaveBeenCalledWith(ORG, 'u2', { role: 'recruiter', invitedBy: ME }, { session: S });
    expect(record).toHaveBeenCalledWith(ORG, ME, 'member.invited', { targetType: 'Membership', targetId: 'm2', metadata: { email: 'bob@example.test', role: 'recruiter' } });
    expect(queues.enqueueJob).toHaveBeenCalledTimes(1);
    expect(queues.enqueueJob.mock.calls[0][2]).toMatchObject({ to: 'bob@example.test' });
    expect(queues.enqueueJob.mock.calls[0][2].text ?? queues.enqueueJob.mock.calls[0][2].html).toContain('Ann');
    expect(queues.enqueueJob.mock.calls[0][2].text ?? queues.enqueueJob.mock.calls[0][2].html).toContain('Acme');
  });

  it('says nothing and writes nothing when the person is already in, and an invited one is invited again', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue({ _id: 'u2' });
    const upsert = vi.spyOn(membershipRepository, 'upsertInvited').mockResolvedValue({ _id: 'm2' });
    membershipRepository.findByOrgAndUser.mockImplementation(async (o, u) => (u === ME ? { role: 'org_admin', status: 'active' } : { status: 'active' }));
    await invites.invite(ORG, ME, { email: 'bob@example.test', role: 'viewer' });
    expect(upsert).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(queues.enqueueJob).not.toHaveBeenCalled();
    membershipRepository.findByOrgAndUser.mockImplementation(async (o, u) => (u === ME ? { role: 'org_admin', status: 'active' } : { status: 'invited' }));
    vi.spyOn(organizationRepository, 'findById').mockResolvedValue({});
    vi.spyOn(userRepository, 'findById').mockResolvedValue({});
    await invites.invite(ORG, ME, { email: 'bob@example.test', role: 'viewer' });
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('makes a one-use link for an address with no account: only the hash of the secret is stored, the link carries the secret', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    const replace = vi.spyOn(orgInviteRepository, 'replacePending').mockImplementation(async (o, row) => ({ _id: '0123456789abcdef01234999', ...row }));
    vi.spyOn(organizationRepository, 'findById').mockResolvedValue({ name: 'Acme' });
    vi.spyOn(userRepository, 'findById').mockResolvedValue({ name: 'Ann' });
    const before = Date.now();
    await invites.invite(ORG, ME, { email: 'New@Example.test', role: 'viewer' });
    const [orgId, row, options] = replace.mock.calls[0];
    expect(orgId).toBe(ORG);
    expect(options).toEqual({ session: S });
    expect(row).toMatchObject({ email: 'new@example.test', role: 'viewer', invitedBy: ME });
    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(before + env.invites.ttlMs);
    expect(row.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + env.invites.ttlMs);
    const message = queues.enqueueJob.mock.calls[0][2];
    const link = JSON.stringify(message).match(/0123456789abcdef01234999\.([A-Za-z0-9_-]{43})/);
    expect(link).toBeTruthy();
    expect(row.tokenHash).toBe(crypto.createHash('sha256').update(link[1]).digest('hex'));
    expect(JSON.stringify(row)).not.toContain(link[1]);
    expect(record).toHaveBeenCalledWith(ORG, ME, 'member.invited', { targetType: 'OrgInvite', targetId: '0123456789abcdef01234999', metadata: { email: 'new@example.test', role: 'viewer' } });
  });

  it('is not an error when the mail cannot be queued or the lookups fail: the invitation exists', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue({ _id: 'u2' });
    vi.spyOn(membershipRepository, 'upsertInvited').mockResolvedValue({ _id: 'm2' });
    vi.spyOn(organizationRepository, 'findById').mockRejectedValue(new Error('db down'));
    vi.spyOn(userRepository, 'findById').mockResolvedValue({});
    await expect(invites.invite(ORG, ME, { email: 'bob@example.test', role: 'viewer' })).resolves.toBeUndefined();
    expect(queues.enqueueJob).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('writes nothing for an inviter who is not an active manager', async () => {
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    const replace = vi.spyOn(orgInviteRepository, 'replacePending').mockResolvedValue({ _id: 'x' });
    membershipRepository.findByOrgAndUser.mockResolvedValue({ role: 'viewer', status: 'active' });
    await expect(invites.invite(ORG, ME, { email: 'a@b.test', role: 'viewer' })).rejects.toMatchObject({ statusCode: 403 });
    expect(replace).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('the list an administrator sees', () => {
  it('has the same fields for both kinds, the newest first, and an expiry for each', async () => {
    const t = (n) => new Date(Date.UTC(2026, 0, n));
    vi.spyOn(membershipRepository, 'listInvited').mockResolvedValue([
      { _id: 'm1', userId: { email: 'a@x.test' }, role: 'viewer', invitedBy: 'u9', updatedAt: t(2) },
      { _id: 'm2', userId: null, role: 'viewer', invitedBy: null, updatedAt: t(4) },
    ]);
    vi.spyOn(orgInviteRepository, 'listPending').mockResolvedValue([{ _id: 'l1', email: 'b@x.test', role: 'recruiter', invitedBy: 'u8', updatedAt: t(3), expiresAt: t(10) }]);
    const items = await invites.listPending(ORG);
    expect(membershipRepository.listInvited).toHaveBeenCalledWith(ORG, expect.any(Date));
    expect(orgInviteRepository.listPending).toHaveBeenCalledWith(ORG, expect.any(Date));
    expect(items.map((i) => i.id)).toEqual(['m2', 'l1', 'm1']);
    expect(items[0]).toEqual({ id: 'm2', email: '', role: 'viewer', invitedById: null, invitedAt: t(4), expiresAt: new Date(t(4).getTime() + env.invites.ttlMs) });
    expect(items[1]).toEqual({ id: 'l1', email: 'b@x.test', role: 'recruiter', invitedById: 'u8', invitedAt: t(3), expiresAt: t(10) });
    expect(items[2].invitedById).toBe('u9');
  });
});

describe('cancelling', () => {
  it('cancels an invited membership first, an invitation link otherwise, and audits which kind', async () => {
    const m = vi.spyOn(membershipRepository, 'cancelInvited').mockResolvedValue({ _id: 'm1' });
    const l = vi.spyOn(orgInviteRepository, 'cancel').mockResolvedValue({ _id: 'l1' });
    await invites.cancel(ORG, ME, 'm1');
    expect(m).toHaveBeenCalledWith(ORG, 'm1', { session: S });
    expect(l).not.toHaveBeenCalled();
    expect(record).toHaveBeenLastCalledWith(ORG, ME, 'invite.cancelled', { targetType: 'Membership', targetId: 'm1' });
    m.mockResolvedValue(null);
    await invites.cancel(ORG, ME, 'l1');
    expect(l).toHaveBeenCalledWith(ORG, 'l1', { session: S });
    expect(record).toHaveBeenLastCalledWith(ORG, ME, 'invite.cancelled', { targetType: 'OrgInvite', targetId: 'l1' });
    l.mockResolvedValue(null);
    await expect(invites.cancel(ORG, ME, 'zzz')).rejects.toMatchObject({ statusCode: 404, message: 'Invitation not found' });
    expect(record).toHaveBeenCalledTimes(2);
  });
});

describe('the invited person', () => {
  const verified = () => vi.spyOn(userRepository, 'findById').mockResolvedValue({ _id: 'u2', email: 'Bob@Example.test', emailVerifiedAt: new Date() });

  it('sees, accepts and declines nothing until the address is verified', async () => {
    for (const user of [{ emailVerifiedAt: null }, null]) {
      vi.spyOn(userRepository, 'findById').mockResolvedValue(user);
      const list = vi.spyOn(membershipRepository, 'listInvitedForUser').mockResolvedValue([]);
      const find = vi.spyOn(membershipRepository, 'findInvitedForUser').mockResolvedValue({ orgId: ORG });
      const decline = vi.spyOn(membershipRepository, 'declineInvited').mockResolvedValue({ orgId: ORG });
      await expect(invites.listMine('u2')).resolves.toEqual({ items: [] });
      await expect(invites.accept('u2', 'm1')).rejects.toMatchObject({ statusCode: 404, message: 'Invitation not found' });
      await expect(invites.decline('u2', 'm1')).rejects.toMatchObject({ statusCode: 404, message: 'Invitation not found' });
      expect(list).not.toHaveBeenCalled();
      expect(find).not.toHaveBeenCalled();
      expect(decline).not.toHaveBeenCalled();
    }
  });

  it('lists what was sent to them with the inviter name and an expiry, after handing over what was sent before they had an account', async () => {
    verified();
    const t = new Date(Date.UTC(2026, 0, 5));
    vi.spyOn(orgInviteRepository, 'listPendingForEmail').mockResolvedValue([]);
    vi.spyOn(membershipRepository, 'listInvitedForUser').mockResolvedValue([
      { _id: 'm1', orgId: { name: 'Acme' }, role: 'viewer', invitedBy: 'u9', updatedAt: t },
      { _id: 'm2', orgId: null, role: 'viewer', invitedBy: null, updatedAt: t },
    ]);
    const names = vi.spyOn(userRepository, 'findNamesByIds').mockResolvedValue([{ _id: 'u9', name: 'Ann' }]);
    const out = await invites.listMine('u2');
    expect(orgInviteRepository.listPendingForEmail).toHaveBeenCalledWith('bob@example.test', expect.any(Date));
    expect(names).toHaveBeenCalledWith(['u9']);
    expect(out.items).toEqual([
      { id: 'm1', orgName: 'Acme', role: 'viewer', invitedBy: 'Ann', invitedAt: t, expiresAt: new Date(t.getTime() + env.invites.ttlMs) },
      { id: 'm2', orgName: '', role: 'viewer', invitedBy: null, invitedAt: t, expiresAt: new Date(t.getTime() + env.invites.ttlMs) },
    ]);
  });

  it('does not look names up when nobody sent the invitations', async () => {
    verified();
    vi.spyOn(orgInviteRepository, 'listPendingForEmail').mockResolvedValue([]);
    vi.spyOn(membershipRepository, 'listInvitedForUser').mockResolvedValue([{ _id: 'm2', orgId: { name: 'A' }, role: 'viewer', invitedBy: null, updatedAt: new Date() }]);
    const names = vi.spyOn(userRepository, 'findNamesByIds').mockResolvedValue([]);
    await invites.listMine('u2');
    expect(names).not.toHaveBeenCalled();
  });

  it('accepts: under the lock, in one transaction, remembers the organization as the next one to open, audits, clears the cache', async () => {
    verified();
    vi.spyOn(membershipRepository, 'findInvitedForUser').mockResolvedValue({ orgId: ORG });
    const accept = vi.spyOn(membershipRepository, 'acceptInvited').mockResolvedValue({ _id: 'm1', orgId: ORG, role: 'recruiter' });
    const update = vi.spyOn(userRepository, 'updateById').mockResolvedValue();
    const clear = vi.spyOn(membershipCache, 'clearAfter');
    await expect(invites.accept('u2', 'm1')).resolves.toEqual({ orgId: ORG, role: 'recruiter' });
    expect(organizationRepository.lockMembership).toHaveBeenCalledWith(ORG, { session: S });
    expect(accept).toHaveBeenCalledWith('u2', 'm1', expect.any(Date), { session: S });
    expect(update).toHaveBeenCalledWith('u2', { lastOrgId: ORG }, { session: S });
    expect(clear).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(ORG, 'u2', 'invite.accepted', { targetType: 'Membership', targetId: 'm1', metadata: { role: 'recruiter' } });
  });

  it('is a 404 when the invitation is not theirs, was withdrawn before the write, or was answered, and nothing is written', async () => {
    verified();
    const find = vi.spyOn(membershipRepository, 'findInvitedForUser').mockResolvedValue(null);
    const accept = vi.spyOn(membershipRepository, 'acceptInvited').mockResolvedValue(null);
    const update = vi.spyOn(userRepository, 'updateById').mockResolvedValue();
    await expect(invites.accept('u2', 'm1')).rejects.toMatchObject({ statusCode: 404, message: 'Invitation not found' });
    expect(accept).not.toHaveBeenCalled();
    find.mockResolvedValue({ orgId: ORG });
    await expect(invites.accept('u2', 'm1')).rejects.toMatchObject({ statusCode: 404, message: 'Invitation not found' });
    expect(update).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('declines and audits, and a missing invitation is a 404', async () => {
    verified();
    const decline = vi.spyOn(membershipRepository, 'declineInvited').mockResolvedValue({ _id: 'm1', orgId: ORG });
    await invites.decline('u2', 'm1');
    expect(decline).toHaveBeenCalledWith('u2', 'm1');
    expect(record).toHaveBeenCalledWith(ORG, 'u2', 'invite.declined', { targetType: 'Membership', targetId: 'm1' });
    decline.mockResolvedValue(null);
    await expect(invites.decline('u2', 'm1')).rejects.toMatchObject({ statusCode: 404, message: 'Invitation not found' });
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('is handed an invitation sent before the account existed once, under the lock, and only the role is audited', async () => {
    vi.spyOn(orgInviteRepository, 'listPendingForEmail').mockResolvedValue([{ _id: 'l1', orgId: ORG, role: 'viewer', invitedBy: 'u9' }, { _id: 'l2', orgId: ORG, role: 'viewer', invitedBy: 'u9' }, { _id: 'l3', orgId: ORG, role: 'viewer', invitedBy: 'u9' }]);
    const spent = vi.spyOn(orgInviteRepository, 'markHandedOver').mockImplementation(async (id) => (id === 'l1' ? null : { _id: id }));
    membershipRepository.findByOrgAndUser.mockImplementation(async (o, u) => (u === 'u2' && spent.mock.calls.length === 3 ? { status: 'invited' } : null));
    const upsert = vi.spyOn(membershipRepository, 'upsertInvited').mockResolvedValue({ _id: 'mm' });
    await invites.handOverPending({ _id: 'u2', email: 'Bob@Example.test' });
    expect(organizationRepository.lockMembership).toHaveBeenCalledTimes(3);
    expect(spent).toHaveBeenCalledWith('l1', expect.any(Date), { session: S });
    expect(membershipRepository.findByOrgAndUser).toHaveBeenCalledWith(ORG, 'u2', { session: S });
    expect(upsert).toHaveBeenCalledTimes(1); // l1 was spent by someone else; l3 found them already in
    expect(upsert).toHaveBeenCalledWith(ORG, 'u2', { role: 'viewer', invitedBy: 'u9' }, { session: S });
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(ORG, 'u2', 'invite.handed_over', { targetType: 'Membership', targetId: 'mm', metadata: { role: 'viewer' } });
  });
});

describe('a signup link', () => {
  const good = `${ORG}.${SECRET}`;

  it.each([
    ['not a string', 42],
    ['no dot', ORG],
    ['dot first', `.${SECRET}`],
    ['not an object id', `zzzz.${SECRET}`],
    ['an object id of another spelling', `${ORG.toUpperCase()}.${SECRET}`],
    ['a short secret', `${ORG}.${SECRET.slice(1)}`],
    ['a long secret', `${ORG}.${SECRET}A`],
    ['a secret with other characters', `${ORG}.${'A'.repeat(42)}+`],
    ['a secret with a bad first character', `${ORG}.!${'A'.repeat(42)}`],
    ['a secret with a space', `${ORG}.${'A'.repeat(42)} `],
    ['over 200 characters', `${ORG}.${SECRET}${'A'.repeat(200)}`],
  ])('is not parsed: %s', (_name, token) => {
    expect(invites.parse(token)).toBeNull();
  });

  it('is parsed into the id and the hash of the secret; a token of exactly 200 characters is judged by its shape, not by length alone', () => {
    expect(invites.parse(good)).toEqual({ inviteId: ORG, tokenHash: crypto.createHash('sha256').update(SECRET).digest('hex') });
    expect(invites.parse(`${ORG}.${'a_-Z09'.repeat(7)}a`)).toMatchObject({ inviteId: ORG }); // 43 characters from the whole alphabet
    expect(invites.parse(`${ORG}.${'A'.repeat(175)}`)).toBeNull(); // 200 characters
  });

  it('is usable only for the address it was sent to (any case, any spaces), and every other case is the same error', async () => {
    const find = vi.spyOn(orgInviteRepository, 'findUsableByToken').mockResolvedValue({ email: 'bob@example.test', orgId: ORG, role: 'viewer', invitedBy: 'u9' });
    await expect(invites.resolveForSignup(good, '  BOB@example.test ')).resolves.toMatchObject({ inviteId: ORG, orgId: ORG, role: 'viewer', invitedBy: 'u9' });
    expect(find).toHaveBeenCalledWith(ORG, expect.any(String), expect.any(Date));
    for (const attempt of [() => invites.resolveForSignup(good, 'eve@example.test'), () => invites.resolveForSignup('junk', 'bob@example.test')]) {
      await expect(attempt()).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN', message: INVALID });
    }
    find.mockResolvedValue(null);
    await expect(invites.resolveForSignup(good, 'bob@example.test')).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_TOKEN', message: INVALID });
  });

  it('previews the address, organization and role, and every unusable link is the same error', async () => {
    const find = vi.spyOn(orgInviteRepository, 'findUsableByToken').mockResolvedValue({ email: 'bob@example.test', orgId: ORG, role: 'viewer' });
    vi.spyOn(organizationRepository, 'findById').mockResolvedValue({ name: 'Acme' });
    await expect(invites.previewForSignup(good)).resolves.toEqual({ email: 'bob@example.test', orgName: 'Acme', role: 'viewer' });
    await expect(invites.previewForSignup('junk')).rejects.toMatchObject({ code: 'INVALID_TOKEN', message: INVALID });
    organizationRepository.findById.mockResolvedValue(null);
    await expect(invites.previewForSignup(good)).rejects.toMatchObject({ code: 'INVALID_TOKEN', message: INVALID });
    find.mockResolvedValue(null);
    await expect(invites.previewForSignup(good)).rejects.toMatchObject({ code: 'INVALID_TOKEN', message: INVALID });
  });

  it('is spent under the lock and makes the new person an active member in the same transaction; a link spent first fails the whole sign-up', async () => {
    const consume = vi.spyOn(orgInviteRepository, 'consume').mockResolvedValue({ _id: 'x' });
    const create = vi.spyOn(membershipRepository, 'create').mockResolvedValue();
    const resolved = { inviteId: ORG, tokenHash: 'h', orgId: ORG, role: 'viewer', invitedBy: 'u9' };
    await invites.joinInTransaction(resolved, 'u2', { session: S });
    expect(organizationRepository.lockMembership).toHaveBeenCalledWith(ORG, { session: S });
    expect(consume).toHaveBeenCalledWith(ORG, 'h', expect.any(Date), { session: S });
    expect(create).toHaveBeenCalledWith({ orgId: ORG, userId: 'u2', role: 'viewer', status: 'active', invitedBy: 'u9' }, { session: S });
    consume.mockResolvedValue(null);
    create.mockClear();
    await expect(invites.joinInTransaction(resolved, 'u2', { session: S })).rejects.toMatchObject({ code: 'INVALID_TOKEN', message: INVALID });
    expect(create).not.toHaveBeenCalled();
  });
});
