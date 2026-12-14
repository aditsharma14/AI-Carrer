const AuditLog = require('./auditLog.model');
const logger = require('../../config/logger');
const auditRepository = require('./audit.repository');
const userRepository = require('../identity/user.repository');
const { markAudited } = require('../../lib/requestContext');

// Talks to the model directly, no repository — this is an internal,
// cross-cutting infra module (every other module calls INTO this one), not
// a domain entity with its own queries to abstract. Same exception as
// notification.service.js.
//
// Deliberately fire-and-forget: a failure to write an audit entry must
// never fail the request that triggered it (inviting a member should not
// 500 because the audit log insert hiccuped) — logged instead, never thrown.
async function record(orgId, actorUserId, action, { targetType = null, targetId = null, metadata = null } = {}) {
  markAudited(); // a service wrote a specific event for this request: the generic request audit (middleware/auditMutations.js) stands down
  try {
    await AuditLog.create({ orgId, actorUserId, action, targetType, targetId, metadata });
  } catch (err) {
    logger.error('audit.record failed', { orgId, action, error: err.message });
  }
}

// The organization's log for its administrator: a page of entries, newest first, each with the actor's name where the account still
// exists (an erased account's entries carry a pseudonymous id and no name, see DATA_LIFECYCLE.md).
async function list(orgId, query = {}) {
  const page = await auditRepository.listByOrg(orgId, query);
  const actorIds = [...new Set(page.items.map((e) => String(e.actorUserId)))];
  const users = actorIds.length ? await userRepository.findNamesByIds(actorIds) : [];
  const nameById = new Map(users.map((u) => [String(u._id), u.name]));
  return {
    items: page.items.map((e) => ({
      id: String(e._id),
      at: e.createdAt,
      actorUserId: String(e.actorUserId),
      actorName: nameById.get(String(e.actorUserId)) ?? null,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId ? String(e.targetId) : null,
      metadata: e.metadata,
    })),
    nextCursor: page.nextCursor,
  };
}

module.exports = { record, list };
