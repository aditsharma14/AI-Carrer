// Logs a seeded user in over real HTTP and returns request helpers bound to
// their token and organization. Login is rate limited (20 per 15 minutes per
// process), so call this once per user per test file, in beforeAll.
async function login(harness, { user, organization }) {
  const res = await harness.request('POST', '/auth/login', { body: { email: user.email, password: user.password } });
  if (res.status !== 200) throw new Error(`login failed for ${user.email}: ${res.status} ${res.text}`);
  const token = res.body.accessToken;
  const orgId = organization.id;
  return {
    token,
    orgId,
    userId: String(user.id),
    request: (method, path, opts = {}) => harness.request(method, path, { token, orgId, ...opts }),
  };
}

// A valid access token for a seeded user, so a test that needs many users does not go
// through the login route. It is exactly what login produces: a signed token naming a
// Session, and the Session row is created here (native driver) because authenticate()
// refuses a token whose session does not exist. Async for that reason.
async function tokenFor(harness, userId) {
  const jwt = require('jsonwebtoken');
  const crypto = require('crypto');
  const env = require('../../../src/config/env');
  const sessions = harness.mongoose.connection.collection('sessions');
  const now = new Date();
  const { insertedId } = await sessions.insertOne({
    userId,
    familyId: crypto.randomUUID(),
    tokenHash: crypto.randomBytes(8).toString('hex'),
    deviceLabel: 'integration test',
    lastUsedAt: now,
    revokedAt: null,
    expiresAt: new Date(now.getTime() + 24 * 3600 * 1000),
    createdAt: now,
    updatedAt: now,
  });
  return jwt.sign({ sub: String(userId), sid: String(insertedId) }, env.jwt.accessSecret, { algorithm: 'HS256', expiresIn: '10m' });
}

module.exports = { login, tokenFor };
