const ApiError = require('../lib/ApiError');

// `schema` is a Zod object whose keys are the parts of the request it checks:
//   z.object({ body: z.object({...}), query: z.object({...}), params: z.object({...}) })
// Every *.validation.js file in the modules is written this way, e.g.
//   const loginSchema = z.object({ body: z.object({ email: ..., password: ... }) });
//
// Runs before the controller so malformed input never reaches business logic.
// Zod's `.parse()` also *coerces and defaults* — so what comes out the other side
// isn't just validated, it's the exact shape the controller expects.
//
// This middleware used to read `schemas.body`, `schemas.query` and `schemas.params`
// off the schema object. A Zod object has no such properties, so it checked nothing
// at all and every request passed (API-04). It now parses the whole
// `{ body, query, params }` against the schema and keeps the parsed values.

// Express 5 defines `req.query` as a getter on the request prototype with no
// setter, so `req.query = parsed` is silently ignored: controllers would get the raw
// strings and none of Zod's coercion or defaults. Defining the property on the
// request itself makes the validated value the one controllers read.
/**
 * @param {{ [x: string]: any; }} req
 * @param {string} key
 * @param {any} value
 */
function setValidated(req, key, value) {
  if (key === 'query') {
    Object.defineProperty(req, 'query', { value, writable: true, configurable: true, enumerable: true });
  } else {
    req[key] = value;
  }
}

/**
 * @param {import('zod').ZodType} schema
 * @returns {import('express').RequestHandler}
 */
module.exports = function validate(schema) {
  /** @type {import('express').RequestHandler & { requestSchema?: any }} */
  const middleware = function (req, res, next) {
    let parsed;
    try {
      parsed = schema.parse({ body: req.body, query: req.query, params: req.params });
    } catch (err) {
      const failure = /** @type {any} */ (err);
      return next(ApiError.badRequest('Validation failed', failure.issues || failure.errors || String(err)));
    }

    // Only the parts the schema declares are replaced; the rest are left as they are.
    for (const key of ['params', 'query', 'body']) {
      if (key in parsed) setValidated(req, key, parsed[key]);
    }
    next();
  };
  middleware.requestSchema = schema;
  return middleware;
};
