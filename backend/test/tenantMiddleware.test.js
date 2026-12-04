import { describe, it, expect, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mongoose = require('mongoose');
const membershipRepository = require('../src/modules/identity/membership.repository');
const resolveTenant = require('../src/middleware/tenant.middleware');

// resolveTenant() ends by running the rate limiter, which sets response headers.
const fakeRes = () => ({ setHeader() {}, set() {}, getHeader() {}, headersSent: false });

// findActiveByUserId() populates orgId, so each membership's orgId is an
// Organization document. This stands in for one without a database: its
// string form is its printed fields (as a Mongoose document's is), which is
// exactly what broke tenant resolution once queries started working.
function populatedMembership(role) {
  const orgId = new mongoose.Types.ObjectId();
  const organization = { _id: orgId, name: 'Acme', plan: 'free', toString: () => `{ _id: ${orgId}, name: 'Acme', plan: 'free' }` };
  return { _id: new mongoose.Types.ObjectId(), orgId: organization, role, expectedId: String(orgId) };
}

const original = membershipRepository.findActiveByUserId;
afterEach(() => {
  membershipRepository.findActiveByUserId = original;
});

function run(memberships, headers = {}) {
  membershipRepository.findActiveByUserId = async () => memberships;
  const req = { user: { id: 'u1' }, headers };
  return new Promise((resolve) => resolveTenant()(req, fakeRes(), (err) => resolve({ req, err })));
}

describe('tenant middleware with populated memberships', () => {
  it('sets req.tenant.id to the organization id, not the printed document', async () => {
    const m = populatedMembership('org_admin');
    const { req, err } = await run([m]);

    expect(err).toBeUndefined();
    expect(req.tenant.id).toBe(m.expectedId);
    expect(req.tenant.role).toBe('org_admin');
  });

  it('matches X-Org-Id against the organization id', async () => {
    const first = populatedMembership('seeker');
    const second = populatedMembership('recruiter');
    const { req, err } = await run([first, second], { 'x-org-id': second.expectedId });

    expect(err).toBeUndefined();
    expect(req.tenant.id).toBe(second.expectedId);
    expect(req.tenant.role).toBe('recruiter');
  });

  it('refuses an X-Org-Id the user is not a member of', async () => {
    const { err } = await run([populatedMembership('seeker')], { 'x-org-id': String(new mongoose.Types.ObjectId()) });

    expect(err.statusCode).toBe(403);
  });

  it('still accepts a membership whose orgId is a bare ObjectId', async () => {
    const orgId = new mongoose.Types.ObjectId();
    const { req } = await run([{ _id: new mongoose.Types.ObjectId(), orgId, role: 'seeker' }]);

    expect(req.tenant.id).toBe(String(orgId));
  });
});
