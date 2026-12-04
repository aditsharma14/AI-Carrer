import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import express from 'express';
import { z } from 'zod';

const require = createRequire(import.meta.url);
const validate = require('../src/middleware/validate.middleware');

describe('API-04: request validation runs, and takes effect under Express 5', () => {
  // Route schemas are written as z.object({ body?, query?, params? }) wrappers.
  const itemsSchema = z.object({
    query: z.object({ limit: z.coerce.number().int().min(1).default(20), tag: z.string().optional() }),
  });
  const createSchema = z.object({ body: z.object({ title: z.string().min(2), count: z.number().int().default(1) }) });

  async function call(method, path, schema, { body } = {}) {
    const app = express();
    app.use(express.json());
    app.all(path.split('?')[0], validate(schema), (req, res) => res.json({ body: req.body, query: req.query, type: typeof req.query?.limit }));
    app.use((err, req, res, _next) => res.status(err.statusCode || 500).json({ code: err.code, message: err.message, details: err.details }));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
        method,
        headers: body !== undefined ? { 'content-type': 'application/json' } : {},
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: await res.json() };
    } finally {
      server.close();
    }
  }

  it('coerces a numeric query string to a number', async () => {
    const { json } = await call('GET', '/items?limit=5', itemsSchema);
    expect(json.query).toMatchObject({ limit: 5 });
    expect(json.type).toBe('number');
  });

  it('applies query defaults when the parameter is absent', async () => {
    const { json } = await call('GET', '/items', itemsSchema);
    expect(json.query).toEqual({ limit: 20 });
  });

  it('drops query parameters the schema does not declare', async () => {
    const { json } = await call('GET', '/items?limit=2&tag=a&unexpected=1', itemsSchema);
    expect(Object.keys(json.query).sort()).toEqual(['limit', 'tag']);
  });

  it('rejects an invalid query value with 400', async () => {
    const { status } = await call('GET', '/items?limit=0', itemsSchema);
    expect(status).toBe(400);
  });

  it('rejects a body that breaks the schema with 400 and the reasons', async () => {
    const { status, json } = await call('POST', '/things', createSchema, { body: { title: 'x' } });
    expect(status).toBe(400);
    expect(json.code).toBe('BAD_REQUEST');
    expect(json.details.length).toBeGreaterThan(0);
  });

  it('rejects a missing body with 400', async () => {
    const { status } = await call('POST', '/things', createSchema);
    expect(status).toBe(400);
  });

  it('passes a valid body through with defaults applied and unknown keys removed', async () => {
    const { status, json } = await call('POST', '/things', createSchema, { body: { title: 'ok!', extra: 'x' } });
    expect(status).toBe(200);
    expect(json.body).toEqual({ title: 'ok!', count: 1 });
  });

  describe('the real route schemas are enforced', () => {
    const { signupSchema, loginSchema } = require('../src/modules/identity/identity.validation');
    const { createJobSchema } = require('../src/modules/jobs/job.validation');
    const run = (schema, req) => {
      let error;
      validate(schema)(req, {}, (err) => {
        error = err;
      });
      return error;
    };

    it('signup: an empty body, a short password and an unknown role are all refused', () => {
      expect(run(signupSchema, { body: {}, query: {}, params: {} })?.statusCode).toBe(400);
      const bad = { name: 'A', email: 'a@b.co', password: 'short', organizationName: 'Org', role: 'admin' };
      expect(run(signupSchema, { body: bad, query: {}, params: {} })?.statusCode).toBe(400);
    });

    it('signup: a valid body is accepted', () => {
      const ok = { name: 'A', email: 'a@b.co', password: 'long-enough-1', organizationName: 'Org', role: 'seeker' };
      expect(run(signupSchema, { body: ok, query: {}, params: {} })).toBeUndefined();
    });

    it('login and createJob refuse an empty body', () => {
      expect(run(loginSchema, { body: {}, query: {}, params: {} })?.statusCode).toBe(400);
      expect(run(createJobSchema, { body: {}, query: {}, params: {} })?.statusCode).toBe(400);
    });
  });
});
