// Explicit policy markers for routes that are NOT guarded by a capability or role
// (RBAC-01). Every route must declare how it is protected, and test/routePolicy.test.js
// walks the real route table and fails for any that declares nothing, so a new route
// cannot be added unprotected by forgetting.
//
// A route is protected by exactly one of:
//   requirePermission('x:y')  a capability the role must hold      (middleware/rbac.middleware.js)
//   requireRole('a', 'b')     one of these roles                    (middleware/rbac.middleware.js)
//   selfScope('why')          open to any authenticated caller, because the route
//                             only ever touches the caller's OWN data (the service or
//                             controller enforces that; the reason says where)
//   publicRoute('why')        no authentication, by design (signup, login, refresh)
//
// The markers do nothing at run time: they are labels the test reads.
function marker(/** @type {any} */ type, /** @type {any} */ reason) {
  if (typeof reason !== 'string' || reason.trim().length < 10) {
    throw new Error(`${type}() needs a reason of at least a few words saying why no capability or role is required`);
  }
  const middleware = (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => next();
  middleware.policy = { type, reason };
  return middleware;
}

// noInput('why') declares a route that reads no params, query or body (audit round 1, M3): test/inputPolicy.test.js fails any route that has
// neither validate(schema) nor noInput(reason), and any noInput route that has a path parameter.
const noInput = (/** @type {any} */ reason) => {
  if (typeof reason !== 'string' || reason.trim().length < 10) throw new Error('noInput() needs a reason of at least a few words saying what the route reads instead');
  const middleware = (/** @type {any} */ req, /** @type {any} */ res, /** @type {any} */ next) => next();
  middleware.inputPolicy = { type: 'none', reason };
  return middleware;
};

const selfScope = (/** @type {any} */ reason) => marker('self', reason);
const publicRoute = (/** @type {any} */ reason) => marker('public', reason);

module.exports = { selfScope, publicRoute, noInput };
