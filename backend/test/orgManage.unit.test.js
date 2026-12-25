import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const transaction = require('../src/lib/transaction');
const userRepository = require('../src/modules/identity/user.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const orgInviteRepository = require('../src/modules/identity/orgInvite.repository');
const organizationRepository = require('../src/modules/identity/organization.repository');
const orgInviteService = require('../src/modules/identity/orgInvite.service');
const identityTeam = require('../src/modules/identity/identityTeam');
const auditService = require('../src/modules/audit/audit.service');

// Every write that needs 'org:manage' checks the ACTOR under the organization lock and writes nothing when it fails (ADR 0040, 0041).
// The integration tests (actorLockOrg.test.js) prove it against real MongoDB; these cover each branch without it.
afterEach(() => vi.restoreAllMocks());
const session = { id: 's' };
const setup = (actor) => {
  vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(session));
  vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue({});
  vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue(actor);
  return vi.spyOn(auditService, 'record').mockResolvedValue();
};
const ADMIN = { role: 'org_admin', status: 'active' };
const REFUSED = [
  ['no longer a member', null],
  ['demoted to recruiter', { role: 'recruiter', status: 'active' }],
  ['suspended', { role: 'org_admin', status: 'suspended' }],
];

describe('the actor is checked under the lock', () => {
  it.each(REFUSED)('a role change by someone who is %s is 403 and writes nothing', async (_l, actor) => {
    const record = setup(actor);
    const set = vi.spyOn(membershipRepository, 'setRole');
    await expect(identityTeam.changeMemberRole('o1', 'u1', 'm1', 'org_admin')).rejects.toMatchObject({ statusCode: 403 });
    expect(set).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it.each(REFUSED)('settings changed by someone who is %s are 403 and nothing is written', async (_l, actor) => {
    const record = setup(actor);
    const update = vi.spyOn(organizationRepository, 'updateById');
    await expect(identityTeam.updateOrgSettings('o1', 'u1', { name: 'X' })).rejects.toMatchObject({ statusCode: 403 });
    expect(update).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it.each(REFUSED)('an invitation sent by someone who is %s is 403, nothing is written and no e-mail is sent', async (_l, actor) => {
    const record = setup(actor);
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    const replace = vi.spyOn(orgInviteRepository, 'replacePending');
    await expect(orgInviteService.invite('o1', 'u1', { email: 'a@b.test', role: 'org_admin' })).rejects.toMatchObject({ statusCode: 403 });
    expect(replace).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it.each(REFUSED)('cancelling an invitation as someone who is %s is 403 and nothing is written', async (_l, actor) => {
    const record = setup(actor);
    const cancelInvited = vi.spyOn(membershipRepository, 'cancelInvited');
    await expect(orgInviteService.cancel('o1', 'u1', 'i1')).rejects.toMatchObject({ statusCode: 403 });
    expect(cancelInvited).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('what happens after the actor passes', () => {
  it('a role change whose membership disappears before the write is 404', async () => {
    setup(ADMIN);
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm1', userId: 'u2', status: 'active', role: 'recruiter' });
    vi.spyOn(membershipRepository, 'setRole').mockResolvedValue(null);
    await expect(identityTeam.changeMemberRole('o1', 'u1', 'm1', 'interviewer')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('cancelling an invitation that does not exist is 404 and records nothing; one that does is audited with its kind', async () => {
    const record = setup(ADMIN);
    vi.spyOn(membershipRepository, 'cancelInvited').mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: 'm1' });
    vi.spyOn(orgInviteRepository, 'cancel').mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: 'i1' });
    await expect(orgInviteService.cancel('o1', 'u1', 'i1')).rejects.toMatchObject({ statusCode: 404 });
    expect(record).not.toHaveBeenCalled();
    await orgInviteService.cancel('o1', 'u1', 'i1');
    await orgInviteService.cancel('o1', 'u1', 'm1');
    expect(record).toHaveBeenNthCalledWith(1, 'o1', 'u1', 'invite.cancelled', { targetType: 'OrgInvite', targetId: 'i1' });
    expect(record).toHaveBeenNthCalledWith(2, 'o1', 'u1', 'invite.cancelled', { targetType: 'Membership', targetId: 'm1' });
  });

  it('inviting somebody who is already in, or whose write returns nothing, sends nothing and records nothing', async () => {
    const record = setup(ADMIN);
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue({ _id: 'u9', email: 'a@b.test' });
    vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValueOnce(ADMIN).mockResolvedValueOnce({ status: 'active' }).mockResolvedValueOnce(ADMIN).mockResolvedValueOnce(null);
    const upsert = vi.spyOn(membershipRepository, 'upsertInvited').mockResolvedValue(null);
    await orgInviteService.invite('o1', 'u1', { email: 'a@b.test', role: 'recruiter' });
    expect(upsert).not.toHaveBeenCalled();
    await orgInviteService.invite('o1', 'u1', { email: 'a@b.test', role: 'recruiter' });
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(record).not.toHaveBeenCalled();
  });

  it('an invitation to an address without an account whose row comes back empty sends nothing', async () => {
    const record = setup(ADMIN);
    vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
    vi.spyOn(orgInviteRepository, 'replacePending').mockResolvedValue(null);
    await orgInviteService.invite('o1', 'u1', { email: 'a@b.test', role: 'recruiter' });
    expect(record).not.toHaveBeenCalled();
  });
});

describe('losing org:manage withdraws what the person sent, and says so in the audit log', () => {
  const sent = [{ orgId: 'o1', role: 'org_admin' }, { orgId: 'o1', role: 'recruiter' }];
  const prepare = () => {
    const record = setup(ADMIN);
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm2', userId: 'u2', role: 'org_admin', status: 'active' });
    vi.spyOn(membershipRepository, 'countOtherActiveAdmins').mockResolvedValue(1);
    vi.spyOn(userRepository, 'findById').mockResolvedValue({ name: 'Bo' });
    const links = vi.spyOn(orgInviteRepository, 'withdrawBy').mockResolvedValue([sent[0]]);
    const members = vi.spyOn(membershipRepository, 'withdrawInvitedBy').mockResolvedValue([sent[1]]);
    return { record, links, members };
  };

  it('a demotion from administrator withdraws both kinds in the same transaction and records the roles and a count only', async () => {
    const { record, links, members } = prepare();
    vi.spyOn(membershipRepository, 'setRole').mockResolvedValue({ _id: 'm2', userId: 'u2', role: 'recruiter', status: 'active' });
    await identityTeam.changeMemberRole('o1', 'u1', 'm2', 'recruiter');
    expect(links).toHaveBeenCalledWith('o1', 'u2', expect.any(Date), { session });
    expect(members).toHaveBeenCalledWith('o1', 'u2', expect.any(Date), { session });
    expect(record).toHaveBeenCalledWith('o1', 'u1', 'invite.withdrawn', { targetType: 'Membership', targetId: 'm2', metadata: { count: 2, roles: { org_admin: 1, recruiter: 1 } } });
  });

  it('a change between roles that both lack org:manage withdraws nothing', async () => {
    const { links } = prepare();
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm2', userId: 'u2', role: 'recruiter', status: 'active' });
    vi.spyOn(membershipRepository, 'setRole').mockResolvedValue({ _id: 'm2', userId: 'u2', role: 'interviewer', status: 'active' });
    await identityTeam.changeMemberRole('o1', 'u1', 'm2', 'interviewer');
    expect(links).not.toHaveBeenCalled();
  });

  it('a removal withdraws them too', async () => {
    const { record, links } = prepare();
    vi.spyOn(membershipRepository, 'deleteById').mockResolvedValue({});
    await identityTeam.removeMember('o1', 'u1', 'm2');
    expect(links).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('o1', 'u1', 'invite.withdrawn', expect.objectContaining({ metadata: { count: 2, roles: { org_admin: 1, recruiter: 1 } } }));
  });
});

describe('deleting an account reports what was withdrawn only for organizations that stay', () => {
  it('counts per organization, leaves out the ones erased with the person, and audits by the pseudonym', async () => {
    const { withdrawEverywhere, auditWithdrawn } = require('../src/modules/identity/inviteWithdrawal');
    vi.spyOn(orgInviteRepository, 'withdrawBy').mockResolvedValue([{ orgId: 'o1', role: 'org_admin' }, { orgId: 'o9', role: 'recruiter' }]);
    vi.spyOn(membershipRepository, 'withdrawInvitedBy').mockResolvedValue([{ orgId: 'o1', role: 'recruiter' }]);
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    const byOrg = await withdrawEverywhere('u1', session, ['o9']);
    expect([...byOrg.keys()]).toEqual(['o1']);
    await auditWithdrawn(byOrg, '64b7f0f2a1b2c3d4e5f60718');
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith('o1', expect.anything(), 'invite.withdrawn', expect.objectContaining({ metadata: { count: 2, roles: { org_admin: 1, recruiter: 1 } } }));
  });
});

describe('accepting an invitation takes the organization lock and reads the invitation again inside the transaction', () => {
  it('is 404 when it is not theirs, and otherwise locks, accepts inside the transaction and audits', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValue({ emailVerifiedAt: new Date() });
    vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(session));
    const lock = vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue({});
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    const remembered = vi.spyOn(userRepository, 'updateById').mockResolvedValue({});
    vi.spyOn(membershipRepository, 'findInvitedForUser').mockResolvedValueOnce(null).mockResolvedValue({ orgId: 'o1' });
    const accept = vi.spyOn(membershipRepository, 'acceptInvited').mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: 'm1', orgId: 'o1', role: 'recruiter' });
    await expect(orgInviteService.accept('u1', 'm1')).rejects.toMatchObject({ statusCode: 404 });
    expect(lock).not.toHaveBeenCalled();
    await expect(orgInviteService.accept('u1', 'm1')).rejects.toMatchObject({ statusCode: 404 }); // withdrawn between the two reads
    expect(lock).toHaveBeenCalledWith('o1', { session });
    expect(await orgInviteService.accept('u1', 'm1')).toEqual({ orgId: 'o1', role: 'recruiter' });
    expect(accept).toHaveBeenLastCalledWith('u1', 'm1', expect.any(Date), { session });
    expect(remembered).toHaveBeenCalledTimes(1);
    expect(remembered).toHaveBeenCalledWith('u1', { lastOrgId: 'o1' }, { session });
    expect(record).toHaveBeenCalledTimes(1);
  });
});
