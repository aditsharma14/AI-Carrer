const AuditLog = require('./auditLog.model');
const { cursorFilter, buildPage } = require('../../lib/pagination');

module.exports = {
  // One organization's entries, newest first. orgId is required and always part of the filter (the tenantScope plugin refuses a query
  // without it); entries with no organization (sign-in, password change: account-level events) are never in an organization's log.
  /**
   * @param {any} orgId
   * @param {{ cursor?: any, actor?: any, action?: any, limit?: any }} param1
   */
  listByOrg(orgId, { cursor, actor, action, limit = 50 } = {}) {
    const filter = { orgId, ...cursorFilter(cursor) };
    if (actor) /** @type {any} */ (filter).actorUserId = actor;
    if (action) /** @type {any} */ (filter).action = action;
    return AuditLog.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean().then((docs) => buildPage(docs, limit));
  },
};
