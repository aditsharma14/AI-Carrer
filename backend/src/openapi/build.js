// R-15. The OpenAPI 3.1 document, GENERATED from the real route table: the paths, methods and path parameters come from the routes,
// the request body/query/params schemas from each route's Zod validation schema (validate.middleware.js exposes it), who may call it
// from the policy markers (middleware/policy.js, rbac.middleware.js), the one-line summaries from openapi/descriptions.js.
// Not described: response bodies (no response schemas exist in the code; the shared error shape is described once) - a stated gap.
const { z } = require('zod');
const descriptions = require('./descriptions');

/**
 * @param {import("express-serve-static-core").Router} router
 */
function routeTable(router) {
  /**
   * @type {{ method: string; path: any; handlers: any; }[]}
   */
  const found = [];
  const walk = (/** @type {any} */ stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((/** @type {{ handle: any; }} */ l) => l.handle) });
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(router.stack);
  return found;
}

const toOpenApiPath = (/** @type {string} */ p) => p.replace(/:([A-Za-z]+)/g, '{$1}');
const jsonSchema = (/** @type {any} */ schema) => {
  try {
    const { $schema, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
    return rest;
  } catch {
    return {};
  }
};

/**
 * @param {string} path
 * @param {{ shape: {}; }} requestSchema
 */
function parametersOf(path, requestSchema) {
  const params = [];
  const shape = requestSchema?.shape || {};
  const named = (/** @type {string} */ part) => jsonSchema(/** @type {any} */ (shape)[part]);
  const pathSchema = /** @type {any} */ (shape).params ? named('params') : null;
  for (const [, name] of path.matchAll(/:([A-Za-z]+)/g)) {
    params.push({ name, in: 'path', required: true, schema: /** @type {any} */ (pathSchema)?.properties?.[name] || { type: 'string' } });
  }
  const query = /** @type {any} */ (shape).query ? named('query') : null;
  for (const [name, schema] of Object.entries(/** @type {any} */ (query)?.properties || {})) {
    params.push({ name, in: 'query', required: (/** @type {any} */ (query).required || []).includes(name), schema });
  }
  return params;
}

const operationIdOf = (/** @type {string} */ method, /** @type {string} */ path) => `${method.toLowerCase()}${path.replace(/[^A-Za-z0-9]+(.)?/g, (/** @type {any} */ _, /** @type {string} */ c) => (c ? c.toUpperCase() : ''))}`;

const requestBodyOf = (/** @type {{ shape: { body: any; }; }} */ requestSchema) => {
  const body = requestSchema?.shape?.body ? jsonSchema(requestSchema.shape.body) : null;
  // Required unless the schema accepts no body at all (z.object({...}).optional()).
  const required = !requestSchema?.shape?.body?.safeParse(undefined).success;
  return body ? { requestBody: { required, content: { 'application/json': { schema: body } } } } : {};
};

/**
 * @param {{ type: any; capability: any; roles: any; reason: any; }} policy
 */
function accessOf(policy) {
  if (!policy) return null;
  const access = { type: policy.type };
  if (policy.capability) /** @type {any} */ (access).capability = policy.capability;
  if (policy.roles) /** @type {any} */ (access).roles = policy.roles;
  if (policy.reason) /** @type {any} */ (access).reason = policy.reason;
  return access;
}

const errorResponse = (/** @type {string} */ description) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
const responses = (/** @type {any} */ idempotent) => ({
  '2XX': { description: 'Success. The response body is not described by a schema in the code.', headers: { 'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' }, 'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' }, 'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' } } },
  '429': { description: 'Rate limited. Wait Retry-After seconds. The body is the Error shape.', headers: { 'Retry-After': { $ref: '#/components/headers/RetryAfter' } }, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
  ...(idempotent ? { '422': { description: 'IDEMPOTENCY_KEY_REUSED: the key was already used for a different request body.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } } : {}),
  '4XX': errorResponse('Client error.'),
  '5XX': errorResponse('Server error (the message is always generic).'),
});

/**
 * @param {{ method: any, path: any, handlers: any }} param0
 */
function operationOf({ method, path, handlers }) {
  const requestSchema = handlers.find((/** @type {{ requestSchema: any; }} */ h) => h.requestSchema)?.requestSchema;
  const policy = handlers.find((/** @type {{ policy: any; }} */ h) => h.policy)?.policy;
  const idempotent = handlers.some((/** @type {{ idempotent: any; }} */ h) => h.idempotent);
  return {
    operationId: operationIdOf(method, path),
    summary: /** @type {any} */ (descriptions)[`${method} ${path}`] || '(undocumented)',
    tags: [path.split('/')[1] || 'root'],
    parameters: [...parametersOf(path, requestSchema), ...(idempotent ? [{ $ref: '#/components/parameters/IdempotencyKey' }] : [])],
    ...requestBodyOf(requestSchema),
    security: policy?.type === 'public' ? [] : [{ bearerAuth: [] }],
    'x-access': accessOf(policy),
    'x-rate-limit-tier': handlers.find((/** @type {{ rateTier: any; }} */ h) => h.rateTier)?.rateTier || 'general (second pass, after the tenant is resolved)',
    responses: responses(idempotent),
  };
}

const components = () => ({
  securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
  parameters: { IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: false, description: 'Optional, 8 to 128 characters of letters, digits, - or _. A retry with the same key and body returns the first result and creates nothing twice; the same key with a different body is 422; a request still running is 409.', schema: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9_-]+$' } } },
  headers: {
    RateLimitLimit: { description: 'Requests allowed in the window (IETF draft RateLimit headers).', schema: { type: 'integer' } },
    RateLimitRemaining: { description: 'Requests left in the window.', schema: { type: 'integer' } },
    RateLimitReset: { description: 'Seconds until the window resets.', schema: { type: 'integer' } },
    RetryAfter: { description: 'Seconds to wait before retrying.', schema: { type: 'integer' } },
  },
  schemas: { Error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } }, required: ['code', 'message'] } },
});

function build(router = require('../routes')) {
  const paths = {};
  for (const route of routeTable(router)) {
    (/** @type {any} */ (paths)[toOpenApiPath(route.path)] ||= {})[route.method.toLowerCase()] = operationOf(route);
  }
  return {
    openapi: '3.1.0',
    info: { title: 'AI Career API', version: '1', description: 'Generated from the route table and validation schemas (backend/src/openapi). Mounted under /api/v1. Tenant routes take the X-Org-Id header.' },
    servers: [{ url: '/api/v1' }],
    paths,
    components: components(),
  };
}

module.exports = { build, routeTable, toOpenApiPath };
