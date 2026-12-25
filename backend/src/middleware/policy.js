// Explicit policy markers for routes that are NOT guarded by a capability or role
//. Every route must declare how it is protected, and test/routePolicy.test.js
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
function marker(/** @type {string} */ type, /** @type {string} */ reason) {
  if (typeof reason !== 'string' || reason.trim().length < 10) {
    throw new Error(`${type}() needs a reason of at least a few words saying why no capability or role is required`);
  }
  const middleware = (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => next();
  middleware.policy = { type, reason };
  return middleware;
}

// noInput('why') declares a route that reads no params, query or body: test/inputPolicy.test.js fails any route that has
// neither validate(schema) nor noInput(reason), and any noInput route that has a path parameter.
const noInput = (/** @type {string} */ reason) => {
  if (typeof reason !== 'string' || reason.trim().length < 10) throw new Error('noInput() needs a reason of at least a few words saying what the route reads instead');
  const middleware = (/** @type {import('express').Request} */ req, /** @type {import('express').Response} */ res, /** @type {import('express').NextFunction} */ next) => next();
  middleware.inputPolicy = { type: 'none', reason };
  return middleware;
};

const selfScope = (/** @type {string} */ reason) => marker('self', reason);
const publicRoute = (/** @type {string} */ reason) => marker('public', reason);

module.exports = { selfScope, publicRoute, noInput };
