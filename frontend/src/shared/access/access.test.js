import { describe, it, expect } from 'vitest';
import { can, ACTIONS, capabilityMatches } from './access';

describe('can', () => {
  it('a hiring manager may run matching and create jobs but not move a candidate or manage the team', () => {
    expect(can('hiring_manager', 'candidate.match')).toBe(true);
    expect(can('hiring_manager', 'job.create')).toBe(true);
    expect(can('hiring_manager', 'candidate.move')).toBe(false);
    expect(can('hiring_manager', 'team.invite')).toBe(false);
  });

  it('an owned action needs the creator, unless the role is administrator', () => {
    expect(can('recruiter', 'job.edit', { userId: 'u1', ownerId: 'u1' })).toBe(true);
    expect(can('recruiter', 'job.edit', { userId: 'u1', ownerId: 'u2' })).toBe(false);
    expect(can('recruiter', 'job.edit')).toBe(false);
    expect(can('org_admin', 'job.edit', { userId: 'u1', ownerId: 'u2' })).toBe(true);
    expect(can('interviewer', 'job.edit', { userId: 'u1', ownerId: 'u1' })).toBe(false);
  });

  it('only an administrator manages the organization', () => {
    for (const action of [
      'team.invite',
      'team.changeRole',
      'team.remove',
      'invite.cancel',
      'org.settings',
    ]) {
      expect(can('org_admin', /** @type {any} */ (action))).toBe(true);
      expect(can('recruiter', /** @type {any} */ (action))).toBe(false);
    }
  });

  it('refuses an action nobody defined, and an unknown role gets nothing', () => {
    expect(() => can('org_admin', /** @type {any} */ ('job.teleport'))).toThrow(/unknown action/i);
    for (const action of Object.keys(ACTIONS))
      expect(can('nobody', /** @type {any} */ (action))).toBe(false);
  });

  it('matches capabilities exactly or by a trailing wildcard, never by prefix', () => {
    expect(capabilityMatches('candidate:*', 'candidate:view')).toBe(true);
    expect(capabilityMatches('candidate:view', 'candidate:viewall')).toBe(false);
    expect(capabilityMatches('job:edit:own', 'job:edit')).toBe(true);
    expect(capabilityMatches('candidate:view', 'candidate:view:other')).toBe(false);
  });
});
