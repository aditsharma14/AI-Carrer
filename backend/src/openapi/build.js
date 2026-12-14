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

const operationIdOf = (method, path) => `${method.toLowerCase()}${path.replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''))}`;

const requestBodyOf = (requestSchema) => {
  const body = requestSchema?.shape?.body ? jsonSchema(requestSchema.shape.body) : null;
  return body ? { requestBody: { required: true, content: { 'application/json': { schema: body } } } } : {};
};

function accessOf(policy) {
  if (!policy) return null;
  const access = { type: policy.type };
  if (policy.capability) access.capability = policy.capability;
  if (policy.roles) access.roles = policy.roles;
  if (policy.reason) access.reason = policy.reason;
  return access;
}

const errorResponse = (description) => ({ description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } });
const responses = () => ({
  '2XX': { description: 'Success. The response body is not described by a schema in the code.' },
  '4XX': errorResponse('Client error.'),
  '5XX': errorResponse('Server error (the message is always generic).'),
});

function operationOf({ method, path, handlers }) {
  const requestSchema = handlers.find((h) => h.requestSchema)?.requestSchema;
  const policy = handlers.find((h) => h.policy)?.policy;
  return {
    operationId: operationIdOf(method, path),
    summary: descriptions[`${method} ${path}`] || '(undocumented)',
    tags: [path.split('/')[1] || 'root'],
    parameters: parametersOf(path, requestSchema),
    ...requestBodyOf(requestSchema),
    security: policy?.type === 'public' ? [] : [{ bearerAuth: [] }],
    'x-access': accessOf(policy),
    'x-rate-limit-tier': handlers.find((h) => h.rateTier)?.rateTier || 'general (second pass, after the tenant is resolved)',
    responses: responses(),
  };
}

const components = () => ({
  securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
  schemas: { Error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' }, details: {}, requestId: { type: 'string' } }, required: ['code', 'message'] } },
});

function build(router = require('../routes')) {
  const paths = {};
  for (const route of routeTable(router)) {
    (paths[toOpenApiPath(route.path)] ||= {})[route.method.toLowerCase()] = operationOf(route);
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
