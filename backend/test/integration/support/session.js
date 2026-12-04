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

module.exports = { login };
