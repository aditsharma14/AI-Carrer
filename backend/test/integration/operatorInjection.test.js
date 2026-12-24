import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg } = require('./support/factories');
const { tokenFor } = require('./support/session');

// Audit round 1, M3. Operator objects ($in, $ne, $where ...) must never reach a Mongo filter. Over real HTTP, on EVERY route in the route
// table that reads params, query or body: the one field is replaced by an operator and everything else is left valid, so a 400 can only
// come from that field. Never 200, never 500.
//   body    a real JSON object: 400.
//   params  the object as text in the path: 400 (an id is 24 hex digits).
//   query   Express's `simple` parser keeps `?x[$ne]=1` as the literal key "x[$ne]", so an object never arrives; the field is then absent.
//           Sent as text (`?x={"$ne":null}`) an id is refused with 400, and the bracket form must behave exactly as if the field were omitted.
// Limits are per user and per minute; this file sends several hundred requests from three users.
process.env.RATE_LIMIT_AI_MAX = '100000';
process.env.RATE_LIMIT_GENERAL_MAX = '100000';
const ID = '507f1f77bcf86cd799439011';
const OPERATORS = [{ $in: [ID] }, { $ne: null }, { $where: '1' }, { $gt: '' }];
const OTHER_ID = '507f1f77bcf86cd799439012';

// One valid request for each route that has input, written by hand, so a mutated field is the only wrong thing in it.
// A route that is not here fails the coverage test below.
const SAMPLES = {
  'POST /auth/signup': { body: { name: 'Ada Lovelace', email: 'ada-op@example.test', password: 'a-long-enough-password', organizationName: 'Engines Ltd', role: 'org_admin' } },
  'POST /auth/login': { body: { email: 'nobody@example.test', password: 'a-long-enough-password' } },
  'PATCH /users/me': { body: { name: 'New Name' } },
  'POST /users/me/password': { body: { currentPassword: 'correct-horse-battery', newPassword: 'another-long-password-1' } },
  'PATCH /organizations/settings': { body: { name: 'Renamed Org' } },
  'POST /organizations/invites': { body: { email: 'invitee@example.test', role: 'recruiter' } },
  'DELETE /organizations/members/:membershipId': { params: { membershipId: ID } },
  'PATCH /organizations/members/:membershipId': { params: { membershipId: ID }, body: { role: 'recruiter' } },
  'DELETE /organizations/invites/:inviteId': { params: { inviteId: ID } },
  'POST /invites/:inviteId/accept': { params: { inviteId: ID } },
  'POST /invites/:inviteId/decline': { params: { inviteId: ID } },
  'POST /auth/forgot-password': { body: { email: 'someone@example.test' } },
  'POST /auth/reset-password': { body: { token: 'a'.repeat(64), password: 'another-long-password-1' } },
  'POST /auth/verify-email': { body: { token: 'a'.repeat(64) } },
  'POST /auth/invitation': { body: { inviteToken: 'a'.repeat(64) } },
  'POST /auth/confirm-email-change': { body: { token: 'a'.repeat(64) } },
  'POST /users/me/email': { body: { newEmail: 'operator-injection-new@example.test', currentPassword: 'correct-horse-battery' } },
  'POST /users/me/export': { body: { password: 'correct-horse-battery' } },
  'DELETE /users/me': { body: { password: 'correct-horse-battery', confirm: 'DELETE' } },
  'GET /resumes': { query: { cursor: '' } },
  'POST /resumes': { body: { title: 'My resume', summary: 'Short summary', skills: ['js'], experience: [], education: [] } },
  'GET /resumes/:resumeId': { params: { resumeId: ID } },
  'PATCH /resumes/:resumeId': { params: { resumeId: ID }, body: { title: 'Renamed' } },
  'DELETE /resumes/:resumeId': { params: { resumeId: ID } },
  'POST /resumes/:resumeId/review': { params: { resumeId: ID } },
  'POST /resumes/:resumeId/ats-score': { params: { resumeId: ID }, body: { jobId: OTHER_ID } },
  'GET /coaching/skill-gap': { query: { targetRole: 'Backend Engineer' } },
  'POST /coaching/sessions/:sessionId/messages': { params: { sessionId: ID }, body: { message: 'hello' } },
  'POST /coaching/sessions/:sessionId/messages/stream': { params: { sessionId: ID }, body: { message: 'hello' } },
  'GET /jobs/:jobId/match': { params: { jobId: ID } },
  'POST /jobs/:jobId/match': { params: { jobId: ID } },
  'GET /jobs/:jobId/candidates': { params: { jobId: ID } },
  'GET /candidates/search': { query: { q: 'node developer', jobId: ID, limit: '10' } },
  'GET /candidates/:candidateId': { params: { candidateId: ID }, query: { jobId: OTHER_ID } },
  'POST /jobs/:jobId/candidates/:candidateId/summary': { params: { jobId: ID, candidateId: OTHER_ID } },
  'GET /jobs': { query: { cursor: '', status: 'open', search: 'node' } },
  'POST /jobs': { body: { title: 'Backend Engineer', description: 'Build and run the API for the hiring product.', status: 'draft' } },
  'GET /jobs/:jobId': { params: { jobId: ID } },
  'PATCH /jobs/:jobId': { params: { jobId: ID }, body: { title: 'Renamed job' } },
  'PATCH /jobs/:jobId/applications/:applicationId/status': { params: { jobId: ID, applicationId: OTHER_ID }, body: { status: 'screening' } },
  'POST /jobs/:jobId/apply': { params: { jobId: ID } },
  'POST /interviews/generate': { body: { targetRole: 'Backend Engineer', type: 'behavioral' } },
  'POST /interviews/mock-sessions': { body: { interviewSetId: ID } },
  'GET /interviews/mock-sessions': { query: { cursor: '' } },
  'GET /interviews/mock-sessions/:sessionId': { params: { sessionId: ID } },
  'POST /interviews/mock-sessions/:sessionId/respond': { params: { sessionId: ID }, body: { answer: 'my answer' } },
  'GET /jobs/matches': { query: { cursor: '' } },
  'GET /learning/recommendations': { query: { skillGapReportId: ID } },
  'POST /learning/plans': { body: { skillGapReportId: ID } },
  'GET /agent-runs/:runId': { params: { runId: ID } },
  'POST /agent-runs/:runId/decision': { params: { runId: ID }, body: { decision: 'approve' } },
  'GET /ai-jobs/:jobId': { params: { jobId: ID } },
  'GET /applications': { query: { cursor: '' } },
  'POST /applications/:applicationId/withdraw': { params: { applicationId: ID } },
  'GET /notifications': { query: { cursor: '' } },
  'POST /notifications/:notificationId/read': { params: { notificationId: ID } },
  'GET /audit-log': { query: { cursor: '', actor: ID, action: 'job.create', limit: '10' } },
  'POST /demo/login': { body: { account: 'seeker' } },
  'POST /feedback': { body: { message: 'This is useful', rating: 5, page: '/jobs' } },
};

describe('operator objects never reach a Mongo filter: every route that has input answers 400', { timeout: 120000 }, () => {
  let harness;
  let routes;
  const tokens = {};
  const orgs = {};

  function allRoutes() {
    const found = [];
    const walk = (stack) => {
      for (const layer of stack) {
        if (layer.route) {
          for (const method of Object.keys(layer.route.methods)) found.push({ method: method.toUpperCase(), path: layer.route.path, handlers: layer.route.stack.map((l) => l.handle) });
        } else if (layer.handle?.stack) walk(layer.handle.stack);
      }
    };
    walk(require('../../src/routes').stack);
    return found;
  }

  beforeAll(async () => {
    harness = await startHarness();
    routes = allRoutes();
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    for (const role of ['seeker', 'org_admin', 'recruiter']) {
      const u = await createUserWithOrg(harness.mongoose, { role });
      tokens[role] = await tokenFor(harness, u.user.id);
      orgs[role] = u.organization.id;
    }
  });

  const call = (role, method, path, { params = {}, query = {}, body, rawQuery } = {}) => {
    const url = path.replace(/:(\w+)/g, (_, name) => encodeURIComponent(typeof params[name] === 'string' ? params[name] : JSON.stringify(params[name])));
    const qs = rawQuery ?? new URLSearchParams(Object.entries(query).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])).toString();
    return harness.request(method, `${url}${qs ? `?${qs}` : ''}`, { token: tokens[role], orgId: role ? orgs[role] : undefined, body: method === 'GET' ? undefined : body, headers: { 'x-requested-with': 'XMLHttpRequest' } });
  };

  // The first role this route lets through to its validation. Validation runs after the role check, so a request that is wrong in one field
  // answers 400 for a role that is allowed in and 401 or 403 for one that is not. (A valid request cannot be used to find out: a wrong
  // password is a 401 too.)
  async function allowedRole(route, sample) {
    const part = ['params', 'query', 'body'].find((p) => Object.keys(sample[p] || {}).length) || 'body';
    const field = Object.keys(sample[part] || {})[0] ?? 'x';
    const probe = { ...sample, [part]: { ...sample[part], [field]: OPERATORS[0] } };
    const isPublic = route.handlers.some((h) => h.policy?.type === 'public');
    if (isPublic) return { role: undefined, res: null }; // a public route has no role to find (and may answer 401 itself, like refresh without a cookie)
    const seen = [];
    for (const role of isPublic ? [undefined] : ['seeker', 'org_admin', 'recruiter']) {
      const res = await call(role, route.method, route.path, probe);
      if (![401, 403].includes(res.status)) return { role, res };
      seen.push(`${role}:${res.status} ${res.text.slice(0, 80)}`);
    }
    return { role: undefined, res: null, none: true, seen };
  }

  it('POST /learning/plans: the case the auditor found, {"skillGapReportId":{"$in":[id]}} and {"$where":"1"}', async () => {
    for (const op of [{ $in: [ID] }, { $where: '1' }]) {
      const res = await harness.request('POST', '/learning/plans', { token: tokens.seeker, orgId: orgs.seeker, body: { skillGapReportId: op } });
      expect(res.status, JSON.stringify(op)).toBe(400);
    }
  });

  it('every route that has input has a sample here, and every sample is a real route', () => {
    const table = new Set(routes.map((r) => `${r.method} ${r.path}`));
    const needing = routes.filter((r) => r.handlers.some((h) => h.requestSchema)).map((r) => `${r.method} ${r.path}`);
    expect(needing.filter((k) => !(k in SAMPLES)), 'validated routes with no sample').toEqual([]);
    expect(Object.keys(SAMPLES).filter((k) => !table.has(k)), 'samples for routes that do not exist').toEqual([]);
  });

  it('a field replaced by an operator answers 400 in the body, 400 in the path, and is refused or ignored in the query; never 200 or 500', async () => {
    const failures = [];
    let mutations = 0;
    for (const route of routes) {
      const validator = route.handlers.find((h) => h.requestSchema);
      const key = `${route.method} ${route.path}`;
      if (!validator || !SAMPLES[key]) continue;
      const sample = SAMPLES[key];
      const { role, none } = await allowedRole(route, sample);
      if (none) {
        failures.push(`${key}: no role is allowed through, so its validation cannot be reached`);
        continue;
      }
      for (const part of ['params', 'query', 'body']) {
        for (const field of Object.keys(sample[part] || {})) {
          for (const op of OPERATORS) {
            mutations += 1;
            const mutated = { ...sample, [part]: { ...sample[part], [field]: op } };
            if (part === 'query') {
              const asText = await call(role, route.method, route.path, mutated);
              const isId = /(^id$|Id$)/.test(field);
              if (asText.status >= 500 || (asText.status === 200 && isId)) failures.push(`${key} ?${field}=${JSON.stringify(op)}: ${asText.status}`);
              if (isId && asText.status !== 400) failures.push(`${key} ?${field} as text: expected 400, got ${asText.status}`);
              // the bracket form arrives as a literal key, so it must behave as if the field were not sent
              const bracket = `${field}[${Object.keys(op)[0]}]=1`;
              const without = { ...sample, query: Object.fromEntries(Object.entries(sample.query).filter(([k]) => k !== field)) };
              const a = await call(role, route.method, route.path, { ...without, rawQuery: `${new URLSearchParams(Object.entries(without.query)).toString()}&${bracket}` });
              const b = await call(role, route.method, route.path, without);
              if (a.status >= 500 || a.status !== b.status) failures.push(`${key} ?${bracket}: ${a.status}, but without the field ${b.status}`);
            } else {
              const res = await call(role, route.method, route.path, mutated);
              if (res.status !== 400) failures.push(`${key} ${part}.${field}=${JSON.stringify(op)}: expected 400, got ${res.status}`);
            }
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(mutations).toBeGreaterThanOrEqual(300);
    expect(failures).toEqual([]);
  });

  it('a route that declares no input ignores operator objects sent anyway: never 500', async () => {
    const failures = [];
    // logout and logout-all end the sessions the other requests use, so they go last
    const ordered = [...routes].sort((a, b) => Number(/logout/.test(a.path)) - Number(/logout/.test(b.path)));
    for (const route of ordered) {
      if (!route.handlers.some((h) => h.inputPolicy)) continue;
      if (route.method === 'DELETE' && route.path === '/users/me') continue;
      const { role, none, seen } = await allowedRole(route, {});
      if (none) {
        failures.push(`${route.method} ${route.path}: no role is allowed through (${seen.join(' | ')})`);
        continue;
      }
      for (const op of OPERATORS) {
        const res = await call(role, route.method, route.path, { rawQuery: `x[$ne]=1&y=${encodeURIComponent(JSON.stringify(op))}`, body: ['GET', 'DELETE'].includes(route.method) ? undefined : { x: op } });
        if (res.status >= 500) failures.push(`${route.method} ${route.path}: ${res.status} for ${JSON.stringify(op)}`);
      }
    }
    expect(failures).toEqual([]);
  });
});
