// The shape of a request after the middleware in this folder has run. A type only: nothing here runs.
/** @typedef {{ id: string, sessionId: string }} AuthUser  set by authenticate() */
/** @typedef {{ id: string, role: string, membershipId: string }} Tenant  set by resolveTenant() */
/** @typedef {import('express').Request & { user?: AuthUser, tenant?: Tenant, requestId?: string }} AppRequest */
/** @typedef {import('express').Request & { user: AuthUser, tenant?: Tenant, requestId?: string }} AuthedRequest  after authenticate() */
module.exports = {};
