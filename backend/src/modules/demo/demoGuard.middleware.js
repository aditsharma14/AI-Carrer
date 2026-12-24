const ApiError = require('../../lib/ApiError');
const env = require('../../config/env');

// In DEMO_MODE every visitor shares the same few accounts, so anything that changes who an account is, sends mail to someone, ends other
// people's sessions or creates a real account is refused (403 DEMO_MODE). Reading and ordinary product use stay open: the point of the
// demo is to try the product. When demo mode is off this middleware does nothing.
//
// Mounted in app.js under /api/v1 before the routes, so `path` is relative to /api/v1. Paths are matched whole (a trailing slash is
// ignored), never by prefix, so an unrelated route that shares a prefix is not caught by accident.
const BLOCKED = [
  { method: 'POST', path: '/auth/signup', what: 'Creating accounts' },
  { method: 'POST', path: '/auth/logout-all', what: 'Signing out everywhere' },
  { method: 'POST', path: '/auth/forgot-password', what: 'Password reset' },
  { method: 'POST', path: '/auth/reset-password', what: 'Password reset' },
  { method: 'POST', path: '/auth/verify-email/resend', what: 'Sending email' },
  { method: 'PATCH', path: '/users/me', what: 'Changing the profile or email' },
  { method: 'POST', path: '/users/me/email', what: 'Changing the email' },
  { method: 'POST', path: '/auth/confirm-email-change', what: 'Changing the email' },
  { method: 'POST', path: '/users/me/password', what: 'Changing the password' },
  { method: 'POST', path: '/users/me/export', what: 'Account export' },
  { method: 'DELETE', path: '/users/me', what: 'Deleting the account' },
  { method: 'PATCH', path: '/organizations/settings', what: 'Changing organization settings' },
  { method: 'POST', path: '/organizations/invites', what: 'Inviting people (it sends email)' },
  { method: 'DELETE', path: '/organizations/members/:membershipId', what: 'Removing members' },
];

const toPattern = (/** @type {string} */ path) => new RegExp(`^${path.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
const COMPILED = BLOCKED.map((b) => ({ ...b, method: b.method.toUpperCase(), pattern: toPattern(b.path) }));

/**
 * @param {() => boolean} isEnabled
 */
function createDemoGuard(isEnabled) {
  return function demoGuard(/** @type {any} */ req, /** @type {any} */ _res, /** @type {import('express').NextFunction} */ next) {
    if (!isEnabled()) return next();
    const method = String(req.method).toUpperCase();
    const path = String(req.path).replace(/\/+$/, '') || '/';
    const hit = COMPILED.find((b) => b.method === method && b.pattern.test(path));
    if (!hit) return next();
    return next(new ApiError(403, 'DEMO_MODE', `${hit.what} is switched off in the public demo. Sign up for your own workspace to use it.`));
  };
}

module.exports = Object.assign(createDemoGuard(() => env.demo.enabled), { createDemoGuard, BLOCKED });
