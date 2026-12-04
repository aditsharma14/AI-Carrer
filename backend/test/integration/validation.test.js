import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');

// API-04: request validation used to check nothing at all, because the middleware
// read `schemas.body` off a Zod object that has no such property. These tests run
// the real app over HTTP against a real database and prove the validator now
// refuses bad input BEFORE any account is created.
const goodSignup = {
  name: 'Ada Lovelace',
  email: 'ada@example.test',
  password: 'a-long-enough-password',
  organizationName: 'Analytical Engines Ltd',
  role: 'org_admin',
};

describe('API-04: the validator refuses bad requests with 400 over real HTTP', () => {
  let harness;
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
  });

  const counts = async () => {
    const db = harness.mongoose.connection;
    return {
      users: await db.collection('users').countDocuments({}),
      organizations: await db.collection('organizations').countDocuments({}),
      memberships: await db.collection('memberships').countDocuments({}),
    };
  };

  // The details array comes from Zod and names the offending field, which shows the
  // refusal came from the validator and not from a later layer.
  const issuePaths = (res) => (res.body.details || []).map((issue) => issue.path.join('.'));

  it('an empty body is refused with 400 and nothing is created', async () => {
    const res = await harness.request('POST', '/auth/signup', { body: {} });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(res.body.message).toBe('Validation failed');
    expect(issuePaths(res)).toEqual(expect.arrayContaining(['body.name', 'body.email', 'body.password', 'body.organizationName', 'body.role']));
    expect(await counts()).toEqual({ users: 0, organizations: 0, memberships: 0 });
  });

  it('a password shorter than 8 characters is refused with 400 and nothing is created', async () => {
    const res = await harness.request('POST', '/auth/signup', { body: { ...goodSignup, password: 'short' } });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(issuePaths(res)).toEqual(['body.password']);
    expect(await counts()).toEqual({ users: 0, organizations: 0, memberships: 0 });
  });

  it('an unknown role is refused with 400 and nothing is created', async () => {
    const res = await harness.request('POST', '/auth/signup', { body: { ...goodSignup, role: 'superuser' } });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
    expect(issuePaths(res)).toEqual(['body.role']);
    expect(await counts()).toEqual({ users: 0, organizations: 0, memberships: 0 });
  });

  it('control: the same request with valid values is accepted, so the refusals above are the validator and not a broken route', async () => {
    const res = await harness.request('POST', '/auth/signup', { body: goodSignup });
    expect(res.status).toBe(201);
    expect((await counts()).users).toBe(1);
  });

  it('login and createJob refuse an empty body too', async () => {
    expect((await harness.request('POST', '/auth/login', { body: {} })).status).toBe(400);

    const signup = await harness.request('POST', '/auth/signup', { body: goodSignup });
    const res = await harness.request('POST', '/jobs', { body: {}, token: signup.body.accessToken });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_REQUEST');
  });

  // No production route takes a numeric query parameter today (the list routes take
  // only `cursor`, `status` and `search`), so a numeric query cannot be observed
  // through the real app's routes. This mounts the REAL validate middleware, unchanged,
  // on a throwaway Express 5 route over real HTTP, which is the only way the number
  // coercion (and Express 5's read-only req.query) can be seen end to end.
  it('a numeric query parameter reaches the handler as a number (real middleware, Express 5, real HTTP)', async () => {
    const express = require('express');
    const { z } = require('zod');
    const validate = require('../../src/middleware/validate.middleware');
    const app = express();
    app.get('/items', validate(z.object({ query: z.object({ limit: z.coerce.number().int().min(1) }) })), (req, res) =>
      res.json({ limit: req.query.limit, type: typeof req.query.limit })
    );
    app.use((err, req, res, _next) => res.status(err.statusCode || 500).json({ code: err.code }));
    const server = await new Promise((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const base = `http://127.0.0.1:${server.address().port}`;
      expect(await (await fetch(`${base}/items?limit=5`)).json()).toEqual({ limit: 5, type: 'number' });
      expect((await fetch(`${base}/items?limit=abc`)).status).toBe(400);
    } finally {
      server.close();
    }
  });
});
