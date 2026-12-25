const ApiError = require('../lib/ApiError');

// role -> list of capability strings. Checked centrally here, never as
// scattered `if (req.tenant.role === 'recruiter' || ...)` checks inside
// controllers — that pattern is exactly how a permission model drifts out of
// sync with itself as a codebase grows past a handful of routes.
/** @type {Record<string, string[]>} */
const PERMISSIONS = {
  org_admin: ['org:manage', 'job:*', 'candidate:*', 'billing:manage', 'resume:*', 'coaching:*', 'interview:*'],
  hiring_manager: ['job:create', 'job:edit:own', 'candidate:view', 'candidate:rank', 'interview:*'],
  recruiter: ['job:create', 'job:edit:own', 'candidate:*', 'interview:*'],
  interviewer: ['candidate:view:assigned', 'interview:conduct'],
  seeker: ['resume:*:own', 'coaching:*:own', 'interview:practice:own', 'learning:*:own'],
};

// How a granted capability matches a required one. It is EXACT, or it uses
// a declared wildcard; it is never a prefix match, so holding "candidate:view" does not
// give "candidate:viewall" or "candidate:view:other".
//   - Segments are compared one by one, separated by ':'.
//   - A final "*" matches one or more remaining segments: "job:*" grants "job:create"
//     and "job:edit:own", but not "jobs:create".
//   - A trailing ":own" is a scope qualifier, not a segment. The middleware cannot check
//     "is this really their resource" because it has not loaded the resource; the
//     service does that. So "resume:*:own" and "resume:*" both grant "resume:list", and
//     a required "job:edit:own" is met by a granted "job:edit" or "job:edit:own".
/**
 * @param {string} capability
 */
function parts(capability) {
  const segments = capability.split(':');
  if (segments.length > 1 && segments[segments.length - 1] === 'own') segments.pop();
  return segments;
}

/**
 * @param {string} granted
 * @param {string} required
 */
function capabilityMatches(granted, required) {
  const g = parts(granted);
  const r = parts(required);
  if (g[g.length - 1] === '*') {
    const prefix = g.slice(0, -1);
    return r.length >= g.length && prefix.every((/** @type {string} */ segment, /** @type {number} */ i) => segment === r[i]);
  }
  return g.length === r.length && g.every((/** @type {string} */ segment, /** @type {number} */ i) => segment === r[i]);
}

// Does this role hold this capability? The same test requirePermission makes, for code that is
// not a route (the agent runtime checks each tool against the caller's role).
/**
 * @param {string} role
 * @param {string} capability
 */
function roleHasCapability(role, capability) {
  return (PERMISSIONS[role] || []).some((/** @type {string} */ g) => capabilityMatches(g, capability));
}

/**
 * @param {string} capability
 */
function requirePermission(capability) {
  const middleware = function (/** @type {import('./requestTypes').AppRequest} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) {
    const role = req.tenant ? req.tenant.role : undefined;
    const granted = (role !== undefined && PERMISSIONS[role]) || [];
    const allowed = granted.some((/** @type {string} */ g) => capabilityMatches(g, capability));
    if (!allowed) {
      return next(ApiError.forbidden(`Role '${role}' lacks capability '${capability}'`));
    }
    next();
  };
  middleware.policy = { type: 'permission', capability };
  return middleware;
}

/**
 * @param {string[]} roles
 */
function requireRole(...roles) {
  const middleware = function (/** @type {import('./requestTypes').AppRequest} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) {
    if (!req.tenant || !roles.includes(req.tenant.role)) {
      return next(ApiError.forbidden(`Requires one of roles: ${roles.join(', ')}`));
    }
    next();
  };
  middleware.policy = { type: 'role', roles };
  return middleware;
}

module.exports = { PERMISSIONS, capabilityMatches, roleHasCapability, requirePermission, requireRole };
