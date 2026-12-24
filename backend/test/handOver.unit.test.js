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
const jobRepository = require('../src/modules/jobs/job.repository');
const applicationRepository = require('../src/modules/jobs/application.repository');
const matchingRepository = require('../src/modules/matching/matching.repository');
const accountRecovery = require('../src/modules/identity/accountRecovery.service');
const accountTokenService = require('../src/modules/identity/accountToken.service');

// Branches of the invitation hand-over, the role change and the matching write that the integration tests cover against real MongoDB,
// checked here without it (ADR 0041, 0042, 0038).
afterEach(() => vi.restoreAllMocks());
const session = { id: 's' };
const runs = () => {
  vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue({}); // hand-over, accept and sign-up take the organization's lock (ADR 0041)
  return vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(session));
};

describe('handing an invitation over to a verified address', () => {
  const row = { _id: 'i1', orgId: 'o1', role: 'recruiter', invitedBy: 'u9' };
  const person = { _id: 'u1', email: 'Pat@Example.test' };

  it('makes an invited membership and marks the invitation handed over', async () => {
    runs();
    const list = vi.spyOn(orgInviteRepository, 'listPendingForEmail').mockResolvedValue([row]);
    vi.spyOn(orgInviteRepository, 'markHandedOver').mockResolvedValue(row);
    vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue(null);
    const upsert = vi.spyOn(membershipRepository, 'upsertInvited').mockResolvedValue({});
    await orgInviteService.handOverPending(person);
    expect(list).toHaveBeenCalledWith('pat@example.test', expect.any(Date));
    expect(upsert).toHaveBeenCalledWith('o1', 'u1', { role: 'recruiter', invitedBy: 'u9' }, { session });
  });

  it('adds nothing when somebody else handed it over first, or the person is already in', async () => {
    runs();
    vi.spyOn(orgInviteRepository, 'listPendingForEmail').mockResolvedValue([row]);
    const upsert = vi.spyOn(membershipRepository, 'upsertInvited').mockResolvedValue({});
    vi.spyOn(orgInviteRepository, 'markHandedOver').mockResolvedValueOnce(null);
    await orgInviteService.handOverPending(person);
    vi.spyOn(orgInviteRepository, 'markHandedOver').mockResolvedValueOnce(row);
    vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue({ status: 'active' });
    await orgInviteService.handOverPending(person);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('shows nothing, and answers accept and decline as not found, until the address is verified', async () => {
    vi.spyOn(userRepository, 'findById').mockResolvedValue({ _id: 'u1', email: 'a@b.test', emailVerifiedAt: null });
    const list = vi.spyOn(membershipRepository, 'listInvitedForUser');
    expect(await orgInviteService.listMine('u1')).toEqual({ items: [] });
    expect(list).not.toHaveBeenCalled();
    await expect(orgInviteService.accept('u1', 'm1')).rejects.toMatchObject({ statusCode: 404 });
    await expect(orgInviteService.decline('u1', 'm1')).rejects.toMatchObject({ statusCode: 404 });
    vi.spyOn(userRepository, 'findById').mockResolvedValue(null);
    expect(await orgInviteService.listMine('u1')).toEqual({ items: [] });
  });

  it('a failed hand-over does not undo the verification', async () => {
    vi.spyOn(accountTokenService, 'consume').mockResolvedValue({ userId: 'u1', email: 'a@b.test' });
    vi.spyOn(userRepository, 'markEmailVerified').mockResolvedValue({ _id: 'u1', email: 'a@b.test' });
    vi.spyOn(auditService, 'record').mockResolvedValue(undefined);
    vi.spyOn(orgInviteService, 'handOverPending').mockRejectedValue(new Error('mongo down'));
    expect(await accountRecovery.verifyEmail({ token: 'x'.repeat(12) })).toEqual({ verified: true });
  });
});

describe('changing a role', () => {
  // the actor (u1) is an active administrator: it is checked under the lock before anything else (ADR 0040)
  const lock = () => {
    vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue({ role: 'org_admin', status: 'active' });
    vi.spyOn(orgInviteRepository, 'withdrawBy').mockResolvedValue([]); // what a demoted administrator had sent: nothing here
    vi.spyOn(membershipRepository, 'withdrawInvitedBy').mockResolvedValue([]);
    return vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue({});
  };
  const audit = () => vi.spyOn(auditService, 'record').mockResolvedValue(undefined);
  const user = () => vi.spyOn(userRepository, 'findById').mockResolvedValue({ name: 'Rae', email: 'rae@example.test' });

  it('says not found for a missing member and for an invitation', async () => {
    runs();
    lock();
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValueOnce(null).mockResolvedValueOnce({ _id: 'm1', status: 'invited', role: 'recruiter' });
    await expect(identityTeam.changeMemberRole('o1', 'u1', 'm1', 'recruiter')).rejects.toMatchObject({ statusCode: 404 });
    await expect(identityTeam.changeMemberRole('o1', 'u1', 'm1', 'org_admin')).rejects.toMatchObject({ statusCode: 404 });
  });

  it('writes nothing and records nothing for the role the member already has', async () => {
    runs();
    lock();
    user();
    const recorded = audit();
    const set = vi.spyOn(membershipRepository, 'setRole');
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm1', userId: 'u2', status: 'active', role: 'recruiter' });
    expect(await identityTeam.changeMemberRole('o1', 'u1', 'm1', 'recruiter')).toMatchObject({ role: 'recruiter' });
    expect(set).not.toHaveBeenCalled();
    expect(recorded).not.toHaveBeenCalled();
  });

  it('refuses to demote the only active administrator, and demotes one while another is left', async () => {
    runs();
    lock();
    user();
    const recorded = audit();
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm1', userId: 'u2', status: 'active', role: 'org_admin' });
    const count = vi.spyOn(membershipRepository, 'countOtherActiveAdmins').mockResolvedValueOnce(0).mockResolvedValueOnce(1);
    const set = vi.spyOn(membershipRepository, 'setRole').mockResolvedValue({ _id: 'm1', userId: 'u2', status: 'active', role: 'recruiter' });
    await expect(identityTeam.changeMemberRole('o1', 'u1', 'm1', 'recruiter')).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    expect(set).not.toHaveBeenCalled();
    expect(await identityTeam.changeMemberRole('o1', 'u1', 'm1', 'recruiter')).toMatchObject({ role: 'recruiter', name: 'Rae' });
    expect(count).toHaveBeenCalledTimes(2);
    expect(recorded).toHaveBeenCalledWith('o1', 'u1', 'member.role_changed', expect.objectContaining({ metadata: { from: 'org_admin', to: 'recruiter' } }));
  });

  it('a suspended administrator is changed without counting the others', async () => {
    runs();
    lock();
    user();
    audit();
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm1', userId: 'u2', status: 'suspended', role: 'org_admin' });
    const count = vi.spyOn(membershipRepository, 'countOtherActiveAdmins');
    vi.spyOn(membershipRepository, 'setRole').mockResolvedValue({ _id: 'm1', userId: 'u2', status: 'suspended', role: 'interviewer' });
    expect(await identityTeam.changeMemberRole('o1', 'u1', 'm1', 'interviewer')).toMatchObject({ role: 'interviewer', status: 'suspended' });
    expect(count).not.toHaveBeenCalled();
  });
});

describe('the repository helpers the hand-over and the matching write use', () => {
  it('liveIds returns the ids that are not withdrawn', async () => {
    const Application = require('../src/modules/jobs/application.model');
    vi.spyOn(Application, 'find').mockReturnValue({ lean: async () => [{ _id: 'a1' }, { _id: 'a3' }] });
    expect([...(await applicationRepository.liveIds('o1', 'j1', ['a1', 'a2', 'a3']))]).toEqual(['a1', 'a3']);
  });

  it('lockApplicants writes the job document, and upsertMany passes the session on', async () => {
    const Job = require('../src/modules/jobs/job.model');
    const write = vi.spyOn(Job, 'findOneAndUpdate').mockResolvedValue({});
    await jobRepository.lockApplicants('o1', 'j1', { session });
    expect(write.mock.calls[0][2]).toMatchObject({ session, timestamps: false });
    const MatchResult = require('../src/modules/matching/matchResult.model');
    const bulk = vi.spyOn(MatchResult, 'bulkWrite').mockResolvedValue({});
    vi.spyOn(MatchResult, 'find').mockReturnValue({ sort: async () => [] });
    await matchingRepository.upsertMany('o1', 'j1', [{ applicationId: 'a1' }], { session });
    expect(bulk.mock.calls[0][1]).toEqual({ session });
  });
});
