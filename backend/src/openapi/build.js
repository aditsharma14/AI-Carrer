// R-15. The OpenAPI 3.1 document, GENERATED from the real route table: the paths, methods and path parameters come from the routes,
// the request body/query/params schemas from each route's Zod validation schema (validate.middleware.js exposes it), who may call it
// from the policy markers (middleware/policy.js, rbac.middleware.js), the one-line summaries from openapi/descriptions.js.
// Not described: response bodies (no response schemas exist in the code; the shared error shape is described once) - a stated gap.
const { z } = require('zod');
const descriptions = require('./descriptions');

function routeTable(router) {
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) });
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(router.stack);
  return found;
}

const toOpenApiPath = (p) => p.replace(/:([A-Za-z]+)/g, '{$1}');
const jsonSchema = (schema) => {
  try {
    const { $schema, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
    return rest;
  } catch {
    return {};
  }
};

function parametersOf(path, requestSchema) {
  const params = [];
  const shape = requestSchema?.shape || {};
  const named = (part) => jsonSchema(shape[part]);
  const pathSchema = shape.params ? named('params') : null;
  for (const [, name] of path.matchAll(/:([A-Za-z]+)/g)) {
    params.push({ name, in: 'path', required: true, schema: pathSchema?.properties?.[name] || { type: 'string' } });
  }
  const query = shape.query ? named('query') : null;
  for (const [name, schema] of Object.entries(query?.properties || {})) {
    params.push({ name, in: 'query', required: (query.required || []).includes(name), schema });
  }
  return params;
}

function build(router = require('../routes')) {
  const paths = {};
  for (const { method, path, handlers } of routeTable(router)) {
    const key = `${method} ${path}`;
    const requestSchema = handlers.find((h) => h.requestSchema)?.requestSchema;
    const policy = handlers.find((h) => h.policy)?.policy;
    const isPublic = policy?.type === 'public';
    const body = requestSchema?.shape?.body ? jsonSchema(requestSchema.shape.body) : null;
    const idempotent = handlers.some((h) => h.idempotent);
    const operation = {
      operationId: `${method.toLowerCase()}${path.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''))}`,
      summary: descriptions[key] || '(undocumented)',
      tags: [path.split('/')[1] || 'root'],
      parameters: [...parametersOf(path, requestSchema), ...(idempotent ? [{ $ref: '#/components/parameters/IdempotencyKey' }] : [])],
      ...(body ? { requestBody: { required: true, content: { 'application/json': { schema: body } } } } : {}),
      security: isPublic ? [] : [{ bearerAuth: [] }],
      'x-access': policy ? { type: policy.type, ...(policy.capability ? { capability: policy.capability } : {}), ...(policy.roles ? { roles: policy.roles } : {}), ...(policy.reason ? { reason: policy.reason } : {}) } : null,
      'x-rate-limit-tier': handlers.find((h) => h.rateTier)?.rateTier || 'general (second pass, after the tenant is resolved)',
      responses: {
        '2XX': { description: 'Success. The response body is not described by a schema in the code.', headers: { 'RateLimit-Limit': { $ref: '#/components/headers/RateLimitLimit' }, 'RateLimit-Remaining': { $ref: '#/components/headers/RateLimitRemaining' }, 'RateLimit-Reset': { $ref: '#/components/headers/RateLimitReset' } } },
        '429': { description: 'Rate limited. Wait Retry-After seconds. The body is the Error shape.', headers: { 'Retry-After': { $ref: '#/components/headers/RetryAfter' } }, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        ...(idempotent ? { '422': { description: 'IDEMPOTENCY_KEY_REUSED: the key was already used for a different request body.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } } } : {}),
        '4XX': { description: 'Client error.', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
        '5XX': { description: 'Server error (the message is always generic).', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    };
    (paths[toOpenApiPath(path)] ||= {})[method.toLowerCase()] = operation;
  }
  return {
    openapi: '3.1.0',
    info: { title: 'AI Career API', version: '1', description: 'Generated from the route table and validation schemas (backend/src/openapi). Mounted under /api/v1. Tenant routes take the X-Org-Id header.' },
    servers: [{ url: '/api/v1' }],
    paths,
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      parameters: { IdempotencyKey: { name: 'Idempotency-Key', in: 'header', required: false, description: 'Optional, 8 to 128 characters of letters, digits, - or _. A retry with the same key and body returns the first result and creates nothing twice; the same key with a different body is 422; a request still running is 409.', schema: { type: 'string', minLength: 8, maxLength: 128, pattern: '^[A-Za-z0-9_-]+$' } } },
      headers: {
        RateLimitLimit: { description: 'Requests allowed in the window (IETF draft RateLimit headers).', schema: { type: 'integer' } },
        RateLimitRemaining: { description: 'Requests left in the window.', schema: { type: 'integer' } },
        RateLimitReset: { description: 'Seconds until the window resets.', schema: { type: 'integer' } },
        RetryAfter: { description: 'Seconds to wait before retrying.', schema: { type: 'integer' } },
      },
      schemas: { Error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } }, required: ['code', 'message'] } },
    },
  };
}

module.exports = { build, routeTable, toOpenApiPath };
