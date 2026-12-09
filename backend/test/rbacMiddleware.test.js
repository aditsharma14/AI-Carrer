import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PERMISSIONS, capabilityMatches, roleHasCapability, requirePermission, requireRole } = require('../src/middleware/rbac.middleware');

const call = (mw, tenant) => { const next = vi.fn(); mw({ tenant }, {}, next); return next.mock.calls[0][0]; };

describe('capabilityMatches', () => {
  it.each([
    ['job:create', 'job:create', true],
    ['job:create', 'job:edit', false],
    ['job:*', 'job:create', true],
    ['job:*', 'job:edit:own', true],
    ['job:*', 'job', false], // "*" needs at least one more segment
    ['job:*', 'jobs:create', false],
    ['candidate:view', 'candidate:viewall', false],
    ['candidate:view', 'candidate:view:other', false],
    ['candidate:view:assigned', 'candidate:view', false],
    ['candidate:view', 'candidate:view:assigned', false],
    ['resume:*:own', 'resume:list', true], // a trailing :own is a scope qualifier, not a segment
    ['resume:*', 'resume:list:own', true],
    ['job:edit', 'job:edit:own', true],
    ['job:edit:own', 'job:edit', true],
    ['*', 'anything', true],
    ['a:b', 'a', false],
    ['a', 'a:b', false],
    ['a:b:c', 'a:b:d', false],
    ['a:b:c', 'x:b:c', false],
    ['own', 'own', true], // a lone "own" is a segment, not a qualifier
  ])('%s grants %s -> %s', (granted, required, expected) => {
    expect(capabilityMatches(granted, required)).toBe(expected);
  });
});

describe('the role table', () => {
  it('holds exactly these roles', () => {
    expect(Object.keys(PERMISSIONS).sort()).toEqual(['hiring_manager', 'interviewer', 'org_admin', 'recruiter', 'seeker']);
  });
  const matrix = {
    org_admin: { yes: ['org:manage', 'job:create', 'job:delete', 'candidate:view', 'billing:manage', 'resume:list', 'coaching:send', 'interview:start'], no: ['learning:save', 'org:other'] },
    hiring_manager: { yes: ['job:create', 'job:edit:own', 'candidate:view', 'candidate:rank', 'interview:conduct'], no: ['job:delete', 'org:manage', 'candidate:delete', 'billing:manage', 'resume:list'] },
    recruiter: { yes: ['job:create', 'job:edit:own', 'candidate:view', 'candidate:delete', 'interview:start'], no: ['job:delete', 'org:manage', 'billing:manage', 'resume:list'] },
    interviewer: { yes: ['candidate:view:assigned', 'interview:conduct'], no: ['candidate:view', 'candidate:rank', 'job:create', 'interview:start', 'org:manage'] },
    seeker: { yes: ['resume:list', 'resume:upload:own', 'coaching:send', 'interview:practice:own', 'learning:save'], no: ['job:create', 'candidate:view', 'org:manage', 'interview:conduct', 'billing:manage'] },
  };
  for (const [role, { yes, no }] of Object.entries(matrix)) {
    it(`${role} holds what it should and nothing it should not`, () => {
      for (const c of yes) expect(roleHasCapability(role, c), `${role} ${c}`).toBe(true);
      for (const c of no) expect(roleHasCapability(role, c), `${role} ${c}`).toBe(false);
    });
  }
  it('an unknown or missing role holds nothing', () => {
    expect(roleHasCapability('ghost', 'job:create')).toBe(false);
    expect(roleHasCapability(undefined, 'job:create')).toBe(false);
  });
});

describe('requirePermission', () => {
  it('allows a holder with no error', () => {
    expect(call(requirePermission('job:create'), { role: 'recruiter' })).toBeUndefined();
  });
  it('403 with the role and capability in the message, for a non-holder, an unknown role, no tenant', () => {
    const err = call(requirePermission('org:manage'), { role: 'seeker' });
    expect(err).toMatchObject({ statusCode: 403, code: 'FORBIDDEN', message: "Role 'seeker' lacks capability 'org:manage'" });
    expect(call(requirePermission('job:create'), { role: 'ghost' }).statusCode).toBe(403);
    const none = call(requirePermission('job:create'), undefined);
    expect(none).toMatchObject({ statusCode: 403, message: "Role 'undefined' lacks capability 'job:create'" });
  });
  it('exposes its policy for the route policy test', () => {
    expect(requirePermission('job:create').policy).toEqual({ type: 'permission', capability: 'job:create' });
  });
});

describe('requireRole', () => {
  it('allows a listed role', () => {
    expect(call(requireRole('org_admin', 'recruiter'), { role: 'recruiter' })).toBeUndefined();
  });
  it('403 naming the roles, for another role or no tenant', () => {
    expect(call(requireRole('org_admin', 'recruiter'), { role: 'seeker' })).toMatchObject({ statusCode: 403, message: 'Requires one of roles: org_admin, recruiter' });
    expect(call(requireRole('org_admin'), undefined)).toMatchObject({ statusCode: 403, message: 'Requires one of roles: org_admin' });
  });
  it('exposes its policy', () => {
    expect(requireRole('a', 'b').policy).toEqual({ type: 'role', roles: ['a', 'b'] });
  });
});
