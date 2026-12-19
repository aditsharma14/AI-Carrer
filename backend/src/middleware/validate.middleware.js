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

module.exports = function validate(/** @type {import("zod").ZodObject<{ body: import("zod").ZodObject<{ currentPassword: import("zod").ZodString; newPassword: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ name: import("zod").ZodOptional<import("zod").ZodString>; settings: import("zod").ZodOptional<import("zod").ZodObject<{ allowSeekerSelfSignup: import("zod").ZodOptional<import("zod").ZodBoolean>; }, import("zod/v4/core").$strip>>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ email: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ token: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ password: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ query: import("zod").ZodObject<{ cursor: import("zod").ZodOptional<import("zod").ZodString>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ title: import("zod").ZodString; summary: import("zod").ZodOptional<import("zod").ZodString>; skills: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodString>>; experience: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodObject<{ title: import("zod").ZodString; company: import("zod").ZodString; startDate: import("zod").ZodString; endDate: import("zod").ZodOptional<import("zod").ZodString>; description: import("zod").ZodOptional<import("zod").ZodString>; }, import("zod/v4/core").$strip>>>; education: import("zod").ZodDefault<import("zod").ZodArray<import("zod").ZodObject<{ school: import("zod").ZodString; degree: import("zod").ZodString; year: import("zod").ZodOptional<import("zod").ZodString>; }, import("zod/v4/core").$strip>>>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ params: import("zod").ZodObject<{ resumeId: import("zod").ZodString; }, import("zod/v4/core").$strip>; body: import("zod").ZodObject<{ title: import("zod").ZodOptional<import("zod").ZodString>; summary: import("zod").ZodOptional<import("zod").ZodString>; skills: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodString>>; experience: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodObject<{ title: import("zod").ZodString; company: import("zod").ZodString; startDate: import("zod").ZodString; endDate: import("zod").ZodOptional<import("zod").ZodString>; description: import("zod").ZodOptional<import("zod").ZodString>; }, import("zod/v4/core").$strip>>>; education: import("zod").ZodOptional<import("zod").ZodArray<import("zod").ZodObject<{ school: import("zod").ZodString; degree: import("zod").ZodString; year: import("zod").ZodOptional<import("zod").ZodString>; }, import("zod/v4/core").$strip>>>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ jobId: import("zod").ZodOptional<import("zod").ZodString>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ query: import("zod").ZodObject<{ targetRole: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ params: import("zod").ZodObject<{ sessionId: import("zod").ZodString; }, import("zod/v4/core").$strip>; body: import("zod").ZodObject<{ message: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ query: import("zod").ZodObject<{ q: import("zod").ZodString; jobId: import("zod").ZodOptional<import("zod").ZodString>; limit: import("zod").ZodDefault<import("zod").ZodCoercedNumber<unknown>>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ title: import("zod").ZodString; location: import("zod").ZodOptional<import("zod").ZodString>; employmentType: import("zod").ZodOptional<import("zod").ZodEnum<{ full_time: "full_time"; part_time: "part_time"; contract: "contract"; internship: "internship"; }>>; description: import("zod").ZodString; status: import("zod").ZodOptional<import("zod").ZodEnum<{ draft: "draft"; open: "open"; }>>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ params: import("zod").ZodObject<{ jobId: import("zod").ZodString; }, import("zod/v4/core").$strip>; body: import("zod").ZodObject<{ title: import("zod").ZodOptional<import("zod").ZodString>; location: import("zod").ZodOptional<import("zod").ZodString>; employmentType: import("zod").ZodOptional<import("zod").ZodEnum<{ full_time: "full_time"; part_time: "part_time"; contract: "contract"; internship: "internship"; }>>; description: import("zod").ZodOptional<import("zod").ZodString>; status: import("zod").ZodOptional<import("zod").ZodEnum<{ draft: "draft"; open: "open"; closed: "closed"; }>>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ params: import("zod").ZodObject<{ jobId: import("zod").ZodString; applicationId: import("zod").ZodString; }, import("zod/v4/core").$strip>; body: import("zod").ZodObject<{ status: import("zod").ZodEnum<{ [x: string]: string; }>; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ body: import("zod").ZodObject<{ interviewSetId: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ params: import("zod").ZodObject<{ sessionId: import("zod").ZodString; }, import("zod/v4/core").$strip>; body: import("zod").ZodObject<{ answer: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip> | import("zod").ZodObject<{ params: import("zod").ZodObject<{ runId: import("zod").ZodString; }, import("zod/v4/core").$strip>; }, import("zod/v4/core").$strip>} */ schema) {
  const middleware = function (/** @type {{ body: any; query: any; params: any; }} */ req, /** @type {any} */ res, /** @type {(arg0: ApiError | undefined) => void} */ next) {
    let parsed;
    try {
      parsed = schema.parse({ body: req.body, query: req.query, params: req.params });
    } catch (err) {
      return next(ApiError.badRequest('Validation failed', err.issues || err.errors || String(err)));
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
