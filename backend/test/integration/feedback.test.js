import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg } = require('./support/factories');

// The feedback widget's API over real HTTP and a real database: stored under the caller's own organization and user, read only by that
// organization's administrators, exported with the person's data and erased with their account.
const PASSWORD = 'correct-horse-battery';

describe('POST /feedback and GET /feedback', () => {
  let harness;
  let a;
  let b;
  let seeker;
  let tokens = {};
  const as = (who, method, path, opts = {}) => harness.request(method, path, { token: tokens[who], ...opts });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    a = await createUserWithOrg(m, { password: PASSWORD, name: 'Admin A' });
    b = await createUserWithOrg(m, { password: PASSWORD, name: 'Admin B' });
    seeker = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD, name: 'Seeker S' });
    for (const [key, who] of [['a', a], ['b', b], ['s', seeker]]) {
      const res = await harness.request('POST', '/auth/login', { body: { email: who.user.email, password: PASSWORD } });
      expect(res.status).toBe(200);
      tokens[key] = res.body.accessToken;
    }
  });
  afterAll(async () => { await harness.stop(); });

  it('stores a note under the caller\'s own organization and user', async () => {
    const res = await as('a', 'POST', '/feedback', { body: { message: 'ORG-A-NOTE the ranking page is slow', rating: 4, page: '/app/candidates' } });
    expect(res.status).toBe(201);
    const row = await harness.mongoose.connection.collection('feedbacks').findOne({ message: /ORG-A-NOTE/ });
    expect(String(row.orgId)).toBe(String(a.organization.id));
    expect(String(row.userId)).toBe(String(a.user.id));
    expect(row.rating).toBe(4);
  });

  it('refuses an organization or user named in the body, and bad input', async () => {
    expect((await as('a', 'POST', '/feedback', { body: { message: 'x', orgId: String(b.organization.id) } })).status).toBe(400);
    expect((await as('a', 'POST', '/feedback', { body: { message: '' } })).status).toBe(400);
    expect((await as('a', 'POST', '/feedback', { body: { message: 'ok', rating: 9 } })).status).toBe(400);
    expect((await harness.request('POST', '/feedback', { body: { message: 'no token' } })).status).toBe(401);
  });

  it('a seeker can leave a note but cannot list notes; an administrator lists only their own organization\'s', async () => {
    expect((await as('s', 'POST', '/feedback', { body: { message: 'SEEKER-NOTE nice coach' } })).status).toBe(201);
    expect((await as('s', 'GET', '/feedback')).status).toBe(403);
    await as('b', 'POST', '/feedback', { body: { message: 'ORG-B-NOTE hello' } });
    const listA = await as('a', 'GET', '/feedback');
    expect(listA.status).toBe(200);
    const text = JSON.stringify(listA.body);
    expect(text).toContain('ORG-A-NOTE');
    expect(text).not.toContain('ORG-B-NOTE');
    expect(text).not.toContain('SEEKER-NOTE');
    const listB = await as('b', 'GET', '/feedback');
    expect(JSON.stringify(listB.body)).not.toContain('ORG-A-NOTE');
  });

  it('is exported with the person\'s data and erased with their account', async () => {
    const exported = await as('s', 'POST', '/users/me/export', { body: { password: PASSWORD } });
    expect(exported.status).toBe(200);
    expect(JSON.stringify(exported.body.feedback)).toContain('SEEKER-NOTE');
    const del = await as('s', 'DELETE', '/users/me', { body: { password: PASSWORD, confirm: 'DELETE' } });
    expect(del.status).toBe(200);
    expect(await harness.mongoose.connection.collection('feedbacks').countDocuments({ message: /SEEKER-NOTE/ })).toBe(0);
    expect(await harness.mongoose.connection.collection('feedbacks').countDocuments({ message: /ORG-A-NOTE/ })).toBe(1);
  });
});
