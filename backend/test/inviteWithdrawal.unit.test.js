import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mongoose = require('mongoose');
const env = require('../src/config/env');
const transaction = require('../src/lib/transaction');
const membershipCache = require('../src/modules/identity/membershipCache');
const organizationRepository = require('../src/modules/identity/organization.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const orgInviteRepository = require('../src/modules/identity/orgInvite.repository');
const auditService = require('../src/modules/audit/audit.service');
const { withdrawInOrganization, withdrawEverywhere, auditWithdrawn } = require('../src/modules/identity/inviteWithdrawal');
const { asManager } = require('../src/modules/identity/orgManage');

// What happens to what a person sent when they lose org:manage, and the check of the actor under the organization's lock, with no database.
const S = { id: 'session' };
afterEach(() => vi.restoreAllMocks());

describe('withdrawing what a person sent', () => {
  it('withdraws the links and the invited memberships in the transaction it is given, the memberships only back to the invitation lifetime', async () => {
    const links = vi.spyOn(orgInviteRepository, 'withdrawBy').mockResolvedValue([{ orgId: 'o1', role: 'viewer' }]);
    const members = vi.spyOn(membershipRepository, 'withdrawInvitedBy').mockResolvedValue([{ orgId: 'o1', role: 'viewer' }, { orgId: 'o1', role: 'recruiter' }]);
    const before = Date.now();
    await expect(withdrawInOrganization('o1', 'u1', S)).resolves.toEqual({ count: 3, roles: { viewer: 2, recruiter: 1 } });
    expect(links).toHaveBeenCalledWith('o1', 'u1', expect.any(Date), { session: S });
    const [, , cutoff, options] = members.mock.calls[0];
    expect(options).toEqual({ session: S });
    expect(cutoff.getTime()).toBeLessThanOrEqual(Date.now() - env.invites.ttlMs);
    expect(cutoff.getTime()).toBeGreaterThanOrEqual(before - env.invites.ttlMs - 1);
  });

  it('reports each organization that stays, and nothing for one that is being deleted with the person', async () => {
    vi.spyOn(orgInviteRepository, 'withdrawBy').mockResolvedValue([{ orgId: 'o1', role: 'viewer' }, { orgId: 'o2', role: 'viewer' }]);
    vi.spyOn(membershipRepository, 'withdrawInvitedBy').mockResolvedValue([{ orgId: 'o1', role: 'recruiter' }, { orgId: 'o3', role: 'viewer' }]);
    const out = await withdrawEverywhere('u1', S, ['o2', { toString: () => 'o3' }]);
    expect([...out.keys()]).toEqual(['o1']);
    expect(out.get('o1')).toEqual({ count: 2, roles: { viewer: 1, recruiter: 1 } });
    expect(orgInviteRepository.withdrawBy).toHaveBeenCalledWith(null, 'u1', expect.any(Date), { session: S });
  });

  it('audits one invite.withdrawn per organization, by the pseudonym, with the count and roles only', async () => {
    const record = vi.spyOn(auditService, 'record').mockResolvedValue();
    const pseudonym = '0123456789abcdef01234567';
    await auditWithdrawn(new Map([['o1', { count: 2, roles: { viewer: 2 } }], ['o2', { count: 1, roles: { recruiter: 1 } }]]), pseudonym);
    const actor = new mongoose.Types.ObjectId(pseudonym);
    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenNthCalledWith(1, 'o1', actor, 'invite.withdrawn', { targetType: 'User', targetId: actor, metadata: { count: 2, roles: { viewer: 2 } } });
    expect(record).toHaveBeenNthCalledWith(2, 'o2', actor, 'invite.withdrawn', { targetType: 'User', targetId: actor, metadata: { count: 1, roles: { recruiter: 1 } } });
  });
});

describe('the actor is checked under the organization lock', () => {
  let actor;
  beforeEach(() => {
    actor = { role: 'org_admin', status: 'active' };
    vi.spyOn(transaction, 'run').mockImplementation((fn) => fn(S));
    vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue();
    vi.spyOn(membershipRepository, 'findByOrgAndUser').mockImplementation(async () => actor);
  });

  it('takes the lock, then reads the actor, both in the transaction, then runs the work with the session and returns its result', async () => {
    const order = [];
    organizationRepository.lockMembership.mockImplementation(async () => order.push('lock'));
    membershipRepository.findByOrgAndUser.mockImplementation(async () => (order.push('actor'), actor));
    await expect(asManager('o1', 'u1', async (session) => (order.push('work'), session))).resolves.toBe(S);
    expect(order).toEqual(['lock', 'actor', 'work']);
    expect(organizationRepository.lockMembership).toHaveBeenCalledWith('o1', { session: S });
    expect(membershipRepository.findByOrgAndUser).toHaveBeenCalledWith('o1', 'u1', { session: S });
  });

  it('refuses, with the same words, an actor who is missing, not active, or has no org:manage, and runs no work', async () => {
    const work = vi.fn();
    for (const a of [null, { role: 'org_admin', status: 'invited' }, { role: 'org_admin', status: 'suspended' }, { role: 'recruiter', status: 'active' }, { role: 'viewer', status: 'active' }]) {
      actor = a;
      await expect(asManager('o1', 'u1', work)).rejects.toMatchObject({ statusCode: 403, message: 'You no longer have permission to manage this organization' });
    }
    expect(work).not.toHaveBeenCalled();
  });

  it('clears the membership cache after the transaction only when the work changes active memberships, whatever the outcome', async () => {
    const clear = vi.spyOn(membershipCache, 'clearAfter');
    await asManager('o1', 'u1', async () => 1);
    expect(clear).not.toHaveBeenCalled();
    await asManager('o1', 'u1', async () => 1, {});
    expect(clear).not.toHaveBeenCalled();
    await asManager('o1', 'u1', async () => 1, { changesActiveMemberships: true });
    expect(clear).toHaveBeenCalledTimes(1);
    actor = null;
    await expect(asManager('o1', 'u1', async () => 1, { changesActiveMemberships: true })).rejects.toMatchObject({ statusCode: 403 });
    expect(clear).toHaveBeenCalledTimes(2);
  });
});
