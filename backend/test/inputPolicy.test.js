import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// Audit round 1, M3. Input validation used to be a habit, not a rule: 36 routes read req.params, req.query or req.body with no validate(),
// and several of the validated ones typed an id as z.string(). This test walks the REAL route table and fails, naming each route, for:
//   - a route with neither validate(schema) nor noInput('why there is no input');
//   - a route that says it has no input but has a path parameter;
//   - a path parameter the route's schema does not declare;
//   - any id (a path parameter, or a params/query/body key named id or ...Id) whose schema accepts anything but a 24-hex ObjectId string.
const VALID_ID = '507f1f77bcf86cd799439011';
const OPERATORS = [{ $in: [VALID_ID] }, { $ne: null }, { $where: '1' }, { $gt: '' }, [VALID_ID]];

function allRoutes() {
  const found = [];
  const walk = (stack) => {
    for (const layer of stack) {
      if (layer.route) {
        for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) });
      } else if (layer.handle?.stack) walk(layer.handle.stack);
    }
  };
  walk(require('../src/routes').stack);
  return found;
}

const isIdKey = (key) => key === 'id' || /Id$/.test(key);
const shapeOf = (schema, part) => schema?.shape?.[part]?.shape ?? null;

// Returns a sentence for each problem.
function offenders(routes) {
  const problems = [];
  for (const { method, path, handlers } of routes) {
    const where = `${method} ${path}`;
    const validator = handlers.find((h) => h.requestSchema);
    const declared = handlers.find((h) => h.inputPolicy);
    const pathParams = (path.match(/:\w+/g) || []).map((p) => p.slice(1));
    if (validator && declared) problems.push(`${where}: both validate() and noInput(); choose one`);
    if (!validator && !declared) {
      problems.push(`${where}: no validate(schema) and no noInput(reason)`);
      continue;
    }
    if (declared) {
      if (pathParams.length) problems.push(`${where}: says it has no input but has path parameter(s) ${pathParams.join(', ')}`);
      continue;
    }
    const params = shapeOf(validator.requestSchema, 'params') || {};
    for (const name of pathParams) if (!(name in params)) problems.push(`${where}: path parameter :${name} is not in the route's params schema`);
    for (const part of ['params', 'query', 'body']) {
      const shape = shapeOf(validator.requestSchema, part) || {};
      for (const [key, leaf] of Object.entries(shape)) {
        if (!isIdKey(key)) continue;
        const bad = [...OPERATORS, 'not-an-id', '', 123, null].filter((v) => leaf.safeParse(v).success);
        if (bad.length) problems.push(`${where}: ${part}.${key} accepts ${JSON.stringify(bad[0])}; ids must be ObjectIds`);
        if (!leaf.safeParse(VALID_ID).success && !leaf.safeParse(undefined).success) problems.push(`${where}: ${part}.${key} refuses a real ObjectId`);
      }
    }
  }
  return problems;
}

describe('every route validates its input, or says it has none (M3)', () => {
  const routes = allRoutes();

  it('finds the routes (guards against the walker silently seeing none)', () => {
    expect(routes.length).toBeGreaterThanOrEqual(60);
  });

  it('has no route without validate() or noInput(), and no id that is not an ObjectId', () => {
    expect(offenders(routes), 'routes with unvalidated input').toEqual([]);
  });

  it('really validates ids on the routes that take them (a count, so the check above cannot pass by finding none)', () => {
    const ids = routes.flatMap(({ handlers }) => {
      const v = handlers.find((h) => h.requestSchema);
      return v ? ['params', 'query', 'body'].flatMap((p) => Object.keys(shapeOf(v.requestSchema, p) || {}).filter(isIdKey)) : [];
    });
    expect(ids.length).toBeGreaterThanOrEqual(20);
  });

  describe('and it would fail for a new route built the careless way', () => {
    const express = require('express');
    const { z } = require('zod');
    const validate = require('../src/middleware/validate.middleware');
    const { noInput } = require('../src/middleware/policy');
    const handler = (req, res) => res.end();
    const routesOf = (build) => {
      const router = express.Router();
      build(router);
      return router.stack.map((layer) => ({ method: Object.keys(layer.route.methods)[0].toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) }));
    };

    it('a route with neither is listed', () => {
      expect(offenders(routesOf((r) => r.get('/things/:thingId', handler)))).toEqual(['GET /things/:thingId: no validate(schema) and no noInput(reason)']);
    });
    it('noInput on a route with a path parameter is listed', () => {
      expect(offenders(routesOf((r) => r.get('/things/:thingId', noInput('claims it reads nothing'), handler)))[0]).toMatch(/says it has no input but has path parameter/);
    });
    it('a path parameter missing from the schema is listed', () => {
      const schema = z.object({ body: z.object({ a: z.string() }) });
      expect(offenders(routesOf((r) => r.post('/things/:thingId', validate(schema), handler)))[0]).toMatch(/:thingId is not in the route's params schema/);
    });
    it('an id typed as a plain string is listed, an ObjectId passes', () => {
      const weak = z.object({ params: z.object({ thingId: z.string() }) });
      expect(offenders(routesOf((r) => r.get('/things/:thingId', validate(weak), handler)))[0]).toMatch(/params.thingId accepts/);
      const good = z.object({ params: z.object({ thingId: z.string().regex(/^[a-f\d]{24}$/i) }) });
      expect(offenders(routesOf((r) => r.get('/things/:thingId', validate(good), handler)))).toEqual([]);
    });
    it('a body id typed as a plain string is listed too', () => {
      const weak = z.object({ body: z.object({ skillGapReportId: z.string() }) });
      expect(offenders(routesOf((r) => r.post('/plans', validate(weak), handler)))[0]).toMatch(/body.skillGapReportId accepts/);
    });
    it('noInput needs a reason', () => {
      expect(() => noInput('')).toThrow();
    });
  });
});
