// Phase 2: in DEMO_MODE the accounts are shared by every visitor, so anything that changes an identity, sends mail or ends other people's
// sessions is refused with a typed error; reading and ordinary product use still work. Off, the guard does nothing at all.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDemoGuard, BLOCKED } = require('../src/modules/demo/demoGuard.middleware');

const run = (guard, method, path) => {
  let error = null;
  let called = false;
  guard({ method, path }, {}, (err) => { called = true; error = err || null; });
  return { called, error };
};

describe('demo guard', () => {
  const on = createDemoGuard(() => true);
  const off = createDemoGuard(() => false);

  it('does nothing when demo mode is off', () => {
    for (const [method, path] of BLOCKED.map((b) => [b.method, b.path.replace(':membershipId', 'abc')])) {
      expect(run(off, method, path)).toEqual({ called: true, error: null });
    }
  });

  it('refuses each identity-changing route with 403 DEMO_MODE', () => {
    expect(BLOCKED.length).toBeGreaterThanOrEqual(10);
    for (const b of BLOCKED) {
      const { error } = run(on, b.method, b.path.replace(':membershipId', '64b000000000000000000001'));
      expect(error, `${b.method} ${b.path}`).toBeTruthy();
      expect(error.statusCode).toBe(403);
      expect(error.code).toBe('DEMO_MODE');
    }
  });

  it('names what is not available, never a secret', () => {
    const { error } = run(on, 'DELETE', '/users/me');
    expect(error.message).toMatch(/demo/i);
    expect(error.message).not.toMatch(/password=|secret|token/i);
  });

  it('lets reads and ordinary product writes through', () => {
    for (const [method, path] of [['GET', '/users/me'], ['GET', '/organizations/settings'], ['POST', '/auth/login'], ['POST', '/resumes'], ['POST', '/jobs'], ['PATCH', '/jobs/64b000000000000000000001'], ['POST', '/coaching/chat'], ['GET', '/jobs']]) {
      expect(run(on, method, path), `${method} ${path}`).toEqual({ called: true, error: null });
    }
  });

  it('ignores a trailing slash and case in the method, so a variant cannot slip past', () => {
    expect(run(on, 'delete', '/users/me/').error?.code).toBe('DEMO_MODE');
    expect(run(on, 'PATCH', '/users/me/').error?.code).toBe('DEMO_MODE');
  });

  it('does not block a different route that shares a prefix', () => {
    expect(run(on, 'GET', '/users/me/export-history')).toEqual({ called: true, error: null });
    expect(run(on, 'POST', '/organizations/invites-preview').error).toBeNull();
  });
});
