// R7. Every successful mutating API call by a signed-in user leaves an audit event.
//
// Services already write specific events for the actions that matter most (member.invited, org.settings_updated, ...) through
// audit.service.record(). This middleware is the floor under them: when a POST/PUT/PATCH/DELETE succeeds (2xx/3xx) and NO service
// wrote an event during the request, it records a generic one — action `http.<method> <route pattern>`, the actor, the organization
// (null for an account-level route) and the request id, never the body. So a new mutating route is audited by default, and
// test/auditCoverage.test.js fails for any route that could not be (an unauthenticated one) and is not listed with a reason.
//
// Fire-and-forget like record(): a failed audit write is logged and never changes the response.
const auditService = require('../modules/audit/audit.service');
const { whenAnswered } = require('../lib/atAnswer');
const { requestState } = require('../lib/requestContext');

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

module.exports = function auditMutations(/** @type {any} */ req, /** @type {any} */ res, /** @type {() => any} */ next) {
  if (!MUTATING.has(req.method)) return next();
  const state = requestState();
  // on the answer the request gets, not on delivery: a mutation that succeeded for a client that has left happened all the same
  whenAnswered(res, () => {
    if (res.statusCode >= 400 || !req.user || state?.audited) return;
    const route = `${req.baseUrl || ''}${req.route?.path || ''}` || 'unmatched';
    auditService
      .record(req.tenant?.id ?? null, req.user.id, `http.${req.method.toLowerCase()} ${route}`, {
        targetType: 'Route',
        metadata: { status: res.statusCode, requestId: req.requestId, generic: true },
      })
      .catch(() => {});
  });
  return next();
};
