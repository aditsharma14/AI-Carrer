import { PERMISSIONS, POLICIES } from './access.generated';

// What a role may do, so a page offers only that (P2-09). The table is generated from the server's own rules (access.generated.js);
// this file only names the actions the pages offer and answers `can`. It hides, it does not protect: the server refuses regardless, and
// backend/test/integration/capabilityTable.test.js sends every action as every role and fails when an offered action answers 403.
//
// owned: the server also requires the person to have created the thing unless they are an administrator (job.service.js updateJob).
export const ACTIONS = {
  'job.create': { route: 'POST /jobs' },
  'job.edit': { route: 'PATCH /jobs/{jobId}', owned: true },
  'candidate.move': { route: 'PATCH /jobs/{jobId}/applications/{applicationId}/status' },
  'candidate.match': { route: 'POST /jobs/{jobId}/match' },
  'team.invite': { route: 'POST /organizations/invites' },
  'team.changeRole': { route: 'PATCH /organizations/members/{membershipId}' },
  'team.remove': { route: 'DELETE /organizations/members/{membershipId}' },
  'invite.cancel': { route: 'DELETE /organizations/invites/{inviteId}' },
  'org.settings': { route: 'PATCH /organizations/settings' },
};

// The same matching rule as backend/src/middleware/rbac.middleware.js capabilityMatches (the backend test compares them for every pair):
// exact, or a declared trailing wildcard; a trailing ":own" is a scope, not a segment.
const parts = (/** @type {string} */ capability) => {
  const segments = capability.split(':');
  if (segments.length > 1 && segments[segments.length - 1] === 'own') segments.pop();
  return segments;
};

export function capabilityMatches(/** @type {string} */ granted, /** @type {string} */ required) {
  const g = parts(granted);
  const r = parts(required);
  if (g[g.length - 1] === '*') {
    const prefix = g.slice(0, -1);
    return r.length >= g.length && prefix.every((segment, i) => segment === r[i]);
  }
  return g.length === r.length && g.every((segment, i) => segment === r[i]);
}

export function roleHasCapability(/** @type {any} */ role, /** @type {string} */ capability) {
  return /** @type {string[]} */ (/** @type {any} */ (PERMISSIONS)[role] || []).some(
    (/** @type {string} */ g) => capabilityMatches(g, capability)
  );
}

/**
 * May this role take this action? For an owned action pass who made the thing: `{ userId, ownerId }`.
 * @param {any} role
 * @param {keyof typeof ACTIONS} action
 * @param {{ userId?: any, ownerId?: any }} [who]
 */
export function can(role, action, { userId, ownerId } = {}) {
  const entry = ACTIONS[action];
  if (!entry) throw new Error(`Unknown action: ${action}`);
  const policy = /** @type {any} */ (POLICIES)[entry.route];
  const allowed = !policy
    ? true
    : policy.roles
      ? policy.roles.includes(role)
      : roleHasCapability(role, policy.capability);
  if (!allowed) return false;
  if ('owned' in entry && entry.owned && role !== 'org_admin') {
    return userId != null && ownerId != null && String(userId) === String(ownerId);
  }
  return true;
}
