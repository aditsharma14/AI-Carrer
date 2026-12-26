import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const transaction = require('../src/lib/transaction');
const membershipCache = require('../src/modules/identity/membershipCache');
const organizationRepository = require('../src/modules/identity/organization.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const orgInviteRepository = require('../src/modules/identity/orgInvite.repository');
const userRepository = require('../src/modules/identity/user.repository');
const auditService = require('../src/modules/audit/audit.service');
const team = require('../src/modules/identity/identityTeam');

// The team code with no database: the repositories are replaced, so each test says what the code asked of them. What the mutation run of the
// sign-in and team code found nobody checking: the last administrator can be neither removed nor demoted, what a removal writes and audits,
// and that a role change that takes org:manage away withdraws the invitations that person sent.
const S = { id: 'session' };
const ORG = 'org1';
const ACTOR = 'actor1';
const admin = (extra = {}) => ({ _id: 'm-admin', userId: 'u-admin', role: 'org_admin', status: 'active', ...extra });
const recruiter = (extra = {}) => ({ _id: 'm-rec', userId: 'u-rec', role: 'recruiter', status: 'active', ...extra });
let record;
let others; // how many other active administrators there are
let target; // the membership the request is about

beforeEach(() => {
  others = 1;
  target = recruiter();
  vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(S));
  vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue();
  vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue(admin({ userId: ACTOR }));
  vi.spyOn(membershipRepository, 'findInOrg').mockImplementation(async () => target);
  vi.spyOn(membershipRepository, 'countOtherActiveAdmins').mockImplementation(async () => others);
  vi.spyOn(membershipRepository, 'deleteById').mockResolvedValue();
  vi.spyOn(membershipRepository, 'setRole').mockImplementation(async (_o, _m, role) => ({ ...target, role }));
  vi.spyOn(membershipRepository, 'withdrawInvitedBy').mockResolvedValue([]);
  vi.spyOn(orgInviteRepository, 'withdrawBy').mockResolvedValue([]);
  vi.spyOn(userRepository, 'findById').mockResolvedValue({ name: 'Rae', email: 'rae@example.test' });
  record = vi.spyOn(auditService, 'record').mockResolvedValue();
  vi.spyOn(membershipCache, 'clearAfter');
});
afterEach(() => vi.restoreAllMocks());

describe('removing a member', () => {
  it('refuses to remove the only active administrator, and writes nothing', async () => {
    target = admin();
    others = 0;
    await expect(team.removeMember(ORG, ACTOR, 'm-admin')).rejects.toMatchObject({ statusCode: 409, code: 'LAST_ADMIN', message: expect.stringContaining('only active administrator') });
    expect(membershipRepository.countOtherActiveAdmins).toHaveBeenCalledWith(ORG, 'm-admin', { session: S });
    expect(membershipRepository.deleteById).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('removes an administrator when another active one is left', async () => {
    target = admin();
    await team.removeMember(ORG, ACTOR, 'm-admin');
    expect(membershipRepository.deleteById).toHaveBeenCalledWith('m-admin', ORG, { session: S });
  });

  it('does not count administrators for anyone who is not an active administrator', async () => {
    for (const m of [recruiter(), admin({ status: 'invited' })]) {
      target = m;
      others = 0;
      await team.removeMember(ORG, ACTOR, String(m._id));
    }
    expect(membershipRepository.countOtherActiveAdmins).not.toHaveBeenCalled();
    expect(membershipRepository.deleteById).toHaveBeenCalledTimes(2);
  });

  it('writes in the transaction it was given, clears the membership cache after it, and audits the removal', async () => {
    await team.removeMember(ORG, ACTOR, 'm-rec');
    expect(membershipRepository.findInOrg).toHaveBeenCalledWith(ORG, 'm-rec', { session: S });
    expect(membershipRepository.deleteById).toHaveBeenCalledWith('m-rec', ORG, { session: S });
    expect(membershipCache.clearAfter).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(ORG, ACTOR, 'member.removed', { targetType: 'Membership', targetId: 'm-rec' });
  });

  it('does nothing and audits nothing for a membership that is not in the organization', async () => {
    target = null;
    await expect(team.removeMember(ORG, ACTOR, 'm-gone')).resolves.toBeUndefined();
    expect(membershipRepository.deleteById).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('withdraws what the person sent in the same transaction, and audits the count and roles only', async () => {
    orgInviteRepository.withdrawBy.mockResolvedValue([{ orgId: ORG, role: 'recruiter' }]);
    membershipRepository.withdrawInvitedBy.mockResolvedValue([{ orgId: ORG, role: 'recruiter' }, { orgId: ORG, role: 'viewer' }]);
    await team.removeMember(ORG, ACTOR, 'm-rec');
    expect(orgInviteRepository.withdrawBy).toHaveBeenCalledWith(ORG, 'u-rec', expect.any(Date), { session: S });
    expect(membershipRepository.withdrawInvitedBy).toHaveBeenCalledWith(ORG, 'u-rec', expect.any(Date), { session: S });
    expect(record).toHaveBeenCalledWith(ORG, ACTOR, 'invite.withdrawn', { targetType: 'Membership', targetId: 'm-rec', metadata: { count: 3, roles: { recruiter: 2, viewer: 1 } } });
  });

  it('is refused for an actor who is not an active manager, before anything is read or written', async () => {
    for (const actor of [null, admin({ status: 'invited' }), recruiter()]) {
      membershipRepository.findByOrgAndUser.mockResolvedValue(actor);
      await expect(team.removeMember(ORG, ACTOR, 'm-rec')).rejects.toMatchObject({ statusCode: 403 });
    }
    expect(membershipRepository.findInOrg).not.toHaveBeenCalled();
    expect(membershipRepository.deleteById).not.toHaveBeenCalled();
    expect(organizationRepository.lockMembership).toHaveBeenCalledWith(ORG, { session: S });
    expect(membershipRepository.findByOrgAndUser).toHaveBeenCalledWith(ORG, ACTOR, { session: S });
  });
});

describe('changing a role', () => {
  it('refuses to demote the only active administrator, and changes nothing', async () => {
    target = admin();
    others = 0;
    await expect(team.changeMemberRole(ORG, ACTOR, 'm-admin', 'recruiter')).rejects.toMatchObject({ statusCode: 409, code: 'LAST_ADMIN', message: expect.stringContaining('role cannot be changed') });
    expect(membershipRepository.countOtherActiveAdmins).toHaveBeenCalledWith(ORG, 'm-admin', { session: S });
    expect(membershipRepository.setRole).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });

  it('demotes an administrator when another is left, and does not count for anyone else', async () => {
    target = admin();
    await team.changeMemberRole(ORG, ACTOR, 'm-admin', 'recruiter');
    expect(membershipRepository.setRole).toHaveBeenCalledWith(ORG, 'm-admin', 'recruiter', { session: S });
    for (const m of [recruiter(), admin({ status: 'invited' })]) {
      membershipRepository.countOtherActiveAdmins.mockClear();
      target = m;
      others = 0;
      if (m.status === 'invited') await expect(team.changeMemberRole(ORG, ACTOR, 'm-rec', 'viewer')).rejects.toMatchObject({ statusCode: 404 });
      else await team.changeMemberRole(ORG, ACTOR, 'm-rec', 'viewer');
      expect(membershipRepository.countOtherActiveAdmins).not.toHaveBeenCalled();
    }
  });

  it('is a 404 for a member who is not there, who is only invited, or who disappears before the write', async () => {
    target = null;
    await expect(team.changeMemberRole(ORG, ACTOR, 'x', 'viewer')).rejects.toMatchObject({ statusCode: 404, message: 'Member not found' });
    target = recruiter({ status: 'invited' });
    await expect(team.changeMemberRole(ORG, ACTOR, 'x', 'viewer')).rejects.toMatchObject({ statusCode: 404, message: 'Member not found' });
    target = recruiter();
    membershipRepository.setRole.mockResolvedValue(null);
    await expect(team.changeMemberRole(ORG, ACTOR, 'x', 'viewer')).rejects.toMatchObject({ statusCode: 404, message: 'Member not found' });
    expect(record).not.toHaveBeenCalled();
  });

  it('is a 409 STALE_EDIT, naming the current role, when the role is not the one the caller saw', async () => {
    await expect(team.changeMemberRole(ORG, ACTOR, 'm-rec', 'viewer', 'org_admin')).rejects.toMatchObject({
      statusCode: 409,
      code: 'STALE_EDIT',
      message: "This member's role was changed after you opened the page: it was 'org_admin', it is now 'recruiter'.",
      details: { current: { membershipId: 'm-rec', role: 'recruiter', status: 'active' } },
    });
    expect(membershipRepository.setRole).not.toHaveBeenCalled();
    await team.changeMemberRole(ORG, ACTOR, 'm-rec', 'viewer', 'recruiter'); // the role the caller saw: it goes through
    expect(membershipRepository.setRole).toHaveBeenCalledTimes(1);
  });

  it('writes nothing and audits nothing when the role is already the one asked for', async () => {
    const out = await team.changeMemberRole(ORG, ACTOR, 'm-rec', 'recruiter');
    expect(membershipRepository.setRole).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
    expect(out).toEqual({ membershipId: 'm-rec', id: 'u-rec', name: 'Rae', email: 'rae@example.test', role: 'recruiter', status: 'active' });
  });

  it('audits the change with the old and new role, and returns the member as the screen shows it', async () => {
    const out = await team.changeMemberRole(ORG, ACTOR, 'm-rec', 'viewer');
    expect(membershipCache.clearAfter).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(ORG, ACTOR, 'member.role_changed', { targetType: 'Membership', targetId: 'm-rec', metadata: { from: 'recruiter', to: 'viewer' } });
    expect(userRepository.findById).toHaveBeenCalledWith('u-rec');
    expect(out).toEqual({ membershipId: 'm-rec', id: 'u-rec', name: 'Rae', email: 'rae@example.test', role: 'viewer', status: 'active' });
  });

  it('answers without a name or address when the user record is gone', async () => {
    userRepository.findById.mockResolvedValue(null);
    const out = await team.changeMemberRole(ORG, ACTOR, 'm-rec', 'viewer');
    expect(out).toMatchObject({ name: undefined, email: undefined, role: 'viewer' });
  });

  it('a suspended administrator can be changed even when no other is active, and nothing they sent is withdrawn (they were not active)', async () => {
    target = admin({ status: 'suspended' });
    others = 0;
    const out = await team.changeMemberRole(ORG, ACTOR, 'm-admin', 'recruiter');
    expect(membershipRepository.countOtherActiveAdmins).not.toHaveBeenCalled();
    expect(membershipRepository.setRole).toHaveBeenCalledWith(ORG, 'm-admin', 'recruiter', { session: S });
    expect(orgInviteRepository.withdrawBy).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalledWith(ORG, ACTOR, 'invite.withdrawn', expect.anything());
    expect(out).toMatchObject({ membershipId: 'm-admin', role: 'recruiter', status: 'suspended' });
  });

  it('a role that changes nothing returns the member as it is and counts no withdrawal', async () => {
    target = recruiter();
    const out = await team.changeMemberRole(ORG, ACTOR, 'm-rec', 'recruiter');
    expect(out).toMatchObject({ membershipId: 'm-rec', role: 'recruiter' });
    expect(membershipRepository.setRole).not.toHaveBeenCalled();
  });

  it('withdraws the invitations of a person who loses org:manage, and only then', async () => {
    orgInviteRepository.withdrawBy.mockResolvedValue([{ orgId: ORG, role: 'viewer' }]);
    target = admin({ _id: 'm-a2', userId: 'u-a2' });
    await team.changeMemberRole(ORG, ACTOR, 'm-a2', 'recruiter');
    expect(orgInviteRepository.withdrawBy).toHaveBeenCalledWith(ORG, 'u-a2', expect.any(Date), { session: S });
    expect(record).toHaveBeenCalledWith(ORG, ACTOR, 'invite.withdrawn', { targetType: 'Membership', targetId: 'm-a2', metadata: { count: 1, roles: { viewer: 1 } } });
    orgInviteRepository.withdrawBy.mockClear();
    target = recruiter();
    await team.changeMemberRole(ORG, ACTOR, 'm-rec', 'viewer'); // neither held org:manage
    target = admin({ _id: 'm-a3' });
    await team.changeMemberRole(ORG, ACTOR, 'm-a3', 'org_admin'); // keeps it (no change at all)
    expect(orgInviteRepository.withdrawBy).not.toHaveBeenCalled();
  });
});

describe('the organization and its members', () => {
  it('reads the settings, and a missing organization is a 404', async () => {
    vi.spyOn(organizationRepository, 'findById').mockResolvedValueOnce({ name: 'Acme' });
    await expect(team.getOrgSettings(ORG)).resolves.toEqual({ name: 'Acme' });
    organizationRepository.findById.mockResolvedValueOnce(null);
    await expect(team.getOrgSettings(ORG)).rejects.toMatchObject({ statusCode: 404, message: 'Organization not found' });
  });

  it('updates the settings as a manager and audits what was changed', async () => {
    const update = vi.spyOn(organizationRepository, 'updateById').mockResolvedValue({ name: 'New' });
    await expect(team.updateOrgSettings(ORG, ACTOR, { name: 'New' })).resolves.toEqual({ name: 'New' });
    expect(update).toHaveBeenCalledWith(ORG, { name: 'New' }, { session: S });
    expect(record).toHaveBeenCalledWith(ORG, ACTOR, 'org.settings_updated', { targetType: 'Organization', targetId: ORG, metadata: { name: 'New' } });
    membershipRepository.findByOrgAndUser.mockResolvedValue(recruiter());
    await expect(team.updateOrgSettings(ORG, ACTOR, { name: 'X' })).rejects.toMatchObject({ statusCode: 403 });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('lists a member with the fields the screen needs and nothing else', async () => {
    vi.spyOn(membershipRepository, 'listByOrg').mockResolvedValue([{ _id: 'm1', userId: { _id: 'u1', name: 'A', email: 'a@x.test', passwordHash: 'secret' }, role: 'viewer', status: 'active' }]);
    await expect(team.listMembers(ORG)).resolves.toEqual([{ membershipId: 'm1', id: 'u1', name: 'A', email: 'a@x.test', role: 'viewer', status: 'active' }]);
    vi.spyOn(membershipRepository, 'findActiveByUserId').mockResolvedValue([{ orgId: { _id: 'o1', name: 'Acme', secret: 1 }, role: 'viewer', extra: 1 }]);
    await expect(team.listMyMemberships('u1')).resolves.toEqual([{ orgId: 'o1', orgName: 'Acme', role: 'viewer' }]);
  });
});
