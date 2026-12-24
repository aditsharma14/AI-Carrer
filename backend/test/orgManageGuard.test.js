import { describe, it, expect, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

for (const k of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || 'org-manage-guard-placeholder-0000';
const require = createRequire(import.meta.url);
const express = require('express');
const { routeTable } = require('../src/openapi/build');
const { requirePermission, requireRole } = require('../src/middleware/rbac.middleware');
const transaction = require('../src/lib/transaction');
const organizationRepository = require('../src/modules/identity/organization.repository');
const membershipRepository = require('../src/modules/identity/membership.repository');
const orgInviteRepository = require('../src/modules/identity/orgInvite.repository');
const userRepository = require('../src/modules/identity/user.repository');
const auditService = require('../src/modules/audit/audit.service');
const identityTeam = require('../src/modules/identity/identityTeam');
const orgInviteService = require('../src/modules/identity/orgInvite.service');

// A write that needs 'org:manage' must go through asManager (identity/orgManage.js), which takes the organization lock and checks the ACTOR
// again inside the transaction (ADR 0040, 0041). requirePermission only looks at the role the caller had when the request began.
// This test finds every such route in the real router, and fails
//   - for a route that is not listed in GUARDED below (a new route: it must be added here, with the call that proves it), and
//   - for a listed route whose service, called as an actor who has just been demoted, does not refuse with 403 and write nothing.
afterEach(() => vi.restoreAllMocks());

/** Routes that write and are open to an administrator only because of their role: GET and HEAD read. */
const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const needsManage = (/** @type {any} */ handler) => {
  const policy = handler.policy;
  if (!policy) return false;
  if (policy.type === 'permission') return policy.capability === 'org:manage';
  if (policy.type === 'role') return policy.roles.includes('org_admin'); // a role check is the same early look at the caller
  return false;
};

/** Every route of the router that writes and needs org:manage (or the org_admin role). */
function manageWrites(/** @type {any} */ router) {
  return routeTable(router).filter((r) => WRITES.has(r.method) && r.handlers.some(needsManage)).map((r) => `${r.method} ${r.path}`);
}

/** The calls that prove a service refuses a demoted actor. Each is `[service call]`; the actor is u1 in organization o1. */
const GUARDED = {
  'PATCH /organizations/settings': () => identityTeam.updateOrgSettings('o1', 'u1', { name: 'X' }),
  'DELETE /organizations/members/:membershipId': () => identityTeam.removeMember('o1', 'u1', 'm1'),
  'PATCH /organizations/members/:membershipId': () => identityTeam.changeMemberRole('o1', 'u1', 'm1', 'recruiter'),
  'POST /organizations/invites': () => orgInviteService.invite('o1', 'u1', { email: 'a@b.test', role: 'org_admin' }),
  'DELETE /organizations/invites/:inviteId': () => orgInviteService.cancel('o1', 'u1', 'i1'),
};

/** Calls the service as an actor who has just been demoted. True when it refuses with 403 and nothing else is written. */
async function refusesDemotedActor(/** @type {() => Promise<any>} */ call) {
  vi.spyOn(transaction, 'run').mockImplementation((fn) => fn({ id: 's' }));
  vi.spyOn(organizationRepository, 'lockMembership').mockResolvedValue({});
  vi.spyOn(membershipRepository, 'findByOrgAndUser').mockResolvedValue({ role: 'recruiter', status: 'active' });
  vi.spyOn(userRepository, 'findByEmail').mockResolvedValue(null);
  const writes = [
    vi.spyOn(auditService, 'record').mockResolvedValue(),
    vi.spyOn(organizationRepository, 'updateById').mockResolvedValue({}),
    vi.spyOn(membershipRepository, 'findInOrg').mockResolvedValue({ _id: 'm1', userId: 'u2', role: 'recruiter', status: 'active' }),
    vi.spyOn(membershipRepository, 'setRole').mockResolvedValue({}),
    vi.spyOn(membershipRepository, 'deleteById').mockResolvedValue({}),
    vi.spyOn(membershipRepository, 'cancelInvited').mockResolvedValue({}),
    vi.spyOn(orgInviteRepository, 'cancel').mockResolvedValue({}),
    vi.spyOn(orgInviteRepository, 'replacePending').mockResolvedValue({ _id: 'i1' }),
  ];
  let status = null;
  try {
    await call();
  } catch (err) {
    status = /** @type {any} */ (err).statusCode ?? null;
  }
  const locked = /** @type {any} */ (organizationRepository.lockMembership).mock.calls.length > 0;
  return status === 403 && locked && writes.every((w) => w.mock.calls.length === 0);
}

describe('every write that needs org:manage checks the actor under the organization lock', () => {
  it('finds the real routes, and every one of them is listed with a call that proves it', () => {
    const found = manageWrites(require('../src/routes'));
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((k) => !(k in GUARDED))).toEqual([]);
    expect(Object.keys(GUARDED).filter((k) => !found.includes(k))).toEqual([]); // a listed route that no longer exists is removed here
  });

  it.each(Object.entries(GUARDED))('%s refuses a demoted actor with 403 and writes nothing', async (_route, call) => {
    expect(await refusesDemotedActor(call)).toBe(true);
  });

  describe('it would catch a mistake', () => {
    it('a new route that needs org:manage and is not listed is reported', () => {
      const router = express.Router();
      router.post('/organizations/new-thing', requirePermission('org:manage'), () => {});
      router.patch('/organizations/other-thing', requireRole('org_admin'), () => {});
      router.get('/organizations/read-only', requirePermission('org:manage'), () => {}); // a read is not a write
      router.post('/jobs', requirePermission('job:create'), () => {}); // another capability
      const found = manageWrites(router);
      expect(found).toEqual(['POST /organizations/new-thing', 'PATCH /organizations/other-thing']);
      expect(found.filter((k) => !(k in GUARDED))).toEqual(found); // both would fail the test above
    });

    it('a service that checks the role before the transaction, as before this fix, is not accepted', async () => {
      const unguarded = async () => {
        await transaction.run(async () => membershipRepository.setRole('o1', 'm1', 'org_admin'));
      };
      expect(await refusesDemotedActor(unguarded)).toBe(false);
    });

    it('a service that takes the lock but never looks at the actor is not accepted', async () => {
      const lockOnly = async () => {
        await transaction.run(async (session) => {
          await organizationRepository.lockMembership('o1', { session });
          return membershipRepository.setRole('o1', 'm1', 'org_admin');
        });
      };
      expect(await refusesDemotedActor(lockOnly)).toBe(false);
    });
  });
});
