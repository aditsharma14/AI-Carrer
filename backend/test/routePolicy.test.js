import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PERMISSIONS, capabilityMatches } = require('../src/middleware/rbac.middleware');

// RBAC-01. Two things, both without a database:
//   1. capabilityMatches is exact (or a declared wildcard), never a prefix match;
//   2. every route in the REAL route table declares how it is protected, and the test
//      fails, naming them, for any that does not.

describe('capabilityMatches is exact or a declared wildcard, never a prefix', () => {
  it.each([
    // [granted, required, expected, why]
    ['candidate:view', 'candidate:view', true, 'exact'],
    ['candidate:view', 'candidate:viewall', false, 'the prefix bug from the audit'],
    ['candidate:view', 'candidate:view:other', false, 'a longer capability is a different capability'],
    ['candidate:view', 'candidate:v', false, 'a shorter one too'],
    ['candidate:view', 'candidate:rank', false, 'a different action'],
    ['candidate:view', 'candidate', false, 'a bare domain'],
    ['job:*', 'job:create', true, 'wildcard, one segment'],
    ['job:*', 'job:edit:own', true, 'wildcard, several segments'],
    ['job:*', 'jobs:create', false, 'wildcard does not match a different domain'],
    ['job:*', 'jobx:create', false, 'nor a domain that merely starts the same'],
    ['job:*', 'job', false, 'the wildcard needs something to match'],
    ['candidate:*', 'candidate:*', true, 'the status route requires the wildcard itself'],
    ['candidate:view', 'candidate:*', false, 'a single action does not satisfy a wildcard requirement'],
    ['resume:*:own', 'resume:list', true, ':own is a scope qualifier; the service checks ownership'],
    ['resume:*:own', 'resume:edit:own', true, 'and a required :own is met too'],
    ['resume:*:own', 'coaching:list', false, 'but only inside its own domain'],
    ['job:edit:own', 'job:edit', true, 'a granted :own meets the unscoped requirement (service enforces ownership)'],
    ['job:edit:own', 'job:edit:own', true, 'exact with :own'],
    ['job:edit:own', 'job:create', false, 'different action'],
    ['candidate:view:assigned', 'candidate:view', false, ':assigned is a real segment, not a qualifier'],
    ['candidate:view:assigned', 'candidate:view:assigned', true, 'exact'],
    ['org:manage', 'org:managex', false, 'no prefix match on the last segment'],
  ])('%s grants %s -> %s (%s)', (granted, required, expected) => {
    expect(capabilityMatches(granted, required)).toBe(expected);
  });

  it('hiring_manager, who holds candidate:view, is refused candidate:viewall and candidate:view:other', () => {
    const holds = (capability) => PERMISSIONS.hiring_manager.some((g) => capabilityMatches(g, capability));
    expect(holds('candidate:view')).toBe(true);
    expect(holds('candidate:viewall')).toBe(false);
    expect(holds('candidate:view:other')).toBe(false);
    expect(holds('candidate:*')).toBe(false);
  });
});

// The real route table, with the middleware each route actually runs.
function allRoutes() {
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) {
          found.push({ method: method.toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) });
        }
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(require('../src/routes').stack);
  return found;
}

const POLICY_TYPES = ['permission', 'role', 'self'];

// Returns a sentence for each route that is not properly protected.
function offenders(routes) {
  const problems = [];
  for (const { method, path, handlers } of routes) {
    const where = `${method} ${path}`;
    const isPublic = handlers.some((h) => h.policy?.type === 'public');
    const authenticated = handlers.some((h) => h.isAuthenticate);
    const policies = handlers.filter((h) => POLICY_TYPES.includes(h.policy?.type));

    if (isPublic) {
      if (authenticated) problems.push(`${where}: marked public but also authenticated`);
      continue;
    }
    if (!authenticated) problems.push(`${where}: not authenticated and not marked publicRoute()`);
    if (policies.length === 0) problems.push(`${where}: declares no policy (requirePermission, requireRole or selfScope)`);
    if (policies.length > 1) problems.push(`${where}: declares ${policies.length} policies; use one`);
    const tenant = handlers.some((h) => h.isTenantResolver);
    if (policies.some((p) => p.policy.type === 'permission' || p.policy.type === 'role') && !tenant) {
      problems.push(`${where}: checks a role or capability without resolveTenant() before it, so req.tenant is not set`);
    }
    // The second pass of the general limit (SEC-05) runs inside resolveTenant(). A route
    // that authenticates but has no tenant must carry its own per-caller limiter.
    if (!tenant && !handlers.some((h) => ['general', 'auth', 'aiHeavy'].includes(h.rateTier))) {
      problems.push(`${where}: authenticated but not rate limited per caller (no resolveTenant() and no rateLimitTier())`);
    }
  }
  return problems;
}

describe('every route declares how it is protected (RBAC-01)', () => {
  const routes = allRoutes();

  it('finds the routes (guards against the walker silently seeing none)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(45);
  });

  it('has no route without a declared policy', () => {
    expect(offenders(routes), 'routes with no declared policy').toEqual([]);
  });

  it('every tenant-scoped route has a policy, and every selfScope states a reason', () => {
    const tenantRoutes = routes.filter((r) => r.handlers.some((h) => h.isTenantResolver));
    expect(tenantRoutes.length).toBeGreaterThan(30);
    for (const route of tenantRoutes) expect(route.handlers.some((h) => POLICY_TYPES.includes(h.policy?.type)), `${route.method} ${route.path}`).toBe(true);
    for (const route of routes) for (const h of route.handlers) if (h.policy?.type === 'self') expect(h.policy.reason.length).toBeGreaterThan(9);
  });

  // The test would be worthless if it could not fail. These feed the same checker routes
  // built the way a developer would add one, and it names them.
  describe('and it would fail for a new unprotected route', () => {
    const express = require('express');
    const authenticate = require('../src/middleware/auth.middleware');
    const resolveTenant = require('../src/middleware/tenant.middleware');
    const { requirePermission } = require('../src/middleware/rbac.middleware');
    const { selfScope } = require('../src/middleware/policy');
    const handler = (req, res) => res.end();
    const routesOf = (build) => {
      const router = express.Router();
      build(router);
      return router.stack.map((layer) => ({ method: Object.keys(layer.route.methods)[0].toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) }));
    };

    it('a tenant route with only authenticate and resolveTenant is listed', () => {
      const problems = offenders(routesOf((r) => r.get('/new-thing', authenticate, resolveTenant(), handler)));
      expect(problems).toEqual(['GET /new-thing: declares no policy (requirePermission, requireRole or selfScope)']);
    });

    it('a route with no authentication at all is listed', () => {
      const problems = offenders(routesOf((r) => r.post('/open', handler)));
      expect(problems.join('\n')).toMatch(/POST \/open: not authenticated/);
    });

    it('a permission check without a tenant is listed', () => {
      const problems = offenders(routesOf((r) => r.get('/x', authenticate, requirePermission('job:create'), handler)));
      expect(problems.join('\n')).toMatch(/without resolveTenant/);
    });

    it('routes that do declare a policy pass', () => {
      expect(offenders(routesOf((r) => {
        r.get('/a', authenticate, resolveTenant(), requirePermission('job:create'), handler);
        r.get('/b', authenticate, resolveTenant(), selfScope('only ever returns the caller\'s own rows'), handler);
      }))).toEqual([]);
    });

    it('an authenticated route with no tenant and no per-caller limiter is listed', () => {
      const rateLimitTier = require('../src/middleware/rateLimit.middleware');
      const reason = 'only the callers own account data';
      const without = offenders(routesOf((r) => r.get('/me-ish', authenticate, selfScope(reason), handler)));
      expect(without.join('\n')).toMatch(/GET \/me-ish: authenticated but not rate limited per caller/);
      const withLimiter = offenders(routesOf((r) => r.get('/me-ish', authenticate, rateLimitTier('general'), selfScope(reason), handler)));
      expect(withLimiter).toEqual([]);
    });

    it('selfScope refuses an empty or token reason', () => {
      expect(() => selfScope('')).toThrow();
      expect(() => selfScope('ok')).toThrow();
    });
  });
});
