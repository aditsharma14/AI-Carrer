import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import { can, ACTIONS } from '../../../frontend/src/shared/access/access.js';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership } = require('./support/factories');
const { login } = require('./support/session');

// P2-09: the pages hide what a role may not do, using one table (frontend/src/shared/access, generated from the server's rules). This
// sends EVERY action as EVERY role to the real API and checks the table against it: an action offered to a role must never answer 403,
// and one that is not offered must answer 403. A new action, or a change to a policy, that the table does not follow fails here.
const PASSWORD = 'correct-horse-battery';
const ROLES = ['org_admin', 'hiring_manager', 'recruiter', 'interviewer'];
const ID = '64b0000000000000000000aa';

describe('what each role is offered against what the API allows', () => {
  let harness;
  const session = {}; // role -> signed-in helpers
  let ownerSession; // a second recruiter, who created the job
  let job;
  let application;
  const bodies = {
    'job.create': { title: 'Backend engineer', location: 'Berlin', description: 'Build and run backend services with node.js and mongodb for our hiring product.', status: 'draft' },
    'job.edit': { title: 'Backend engineer II', contentRev: 0 },
    'candidate.move': { status: 'screening' },
    'team.invite': { email: 'someone@capability.test', role: 'recruiter' },
    'team.changeRole': { role: 'recruiter' },
    'org.settings': { name: 'Renamed by test' },
  };

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const admin = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    const organization = admin.organization;
    session.org_admin = { ...(await login(harness, admin)), user: admin.user };
    for (const role of ROLES.slice(1)) {
      const user = await createUser(harness.mongoose, { password: PASSWORD, name: `A ${role}` });
      await createMembership(harness.mongoose, { orgId: organization.id, userId: user.id, role });
      session[role] = { ...(await login(harness, { user, organization })), user };
    }
    const owner = await createUser(harness.mongoose, { password: PASSWORD, name: 'Owen Owner' });
    await createMembership(harness.mongoose, { orgId: organization.id, userId: owner.id, role: 'recruiter' });
    ownerSession = { ...(await login(harness, { user: owner, organization })), user: owner };
    job = (await ownerSession.request('POST', '/jobs', { body: bodies['job.create'] })).body;
    const seeker = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Sam Seeker' });
    const seekerSession = await login(harness, seeker);
    application = (await seekerSession.request('POST', `/jobs/${job.id}/apply`)).body;
  });
  afterAll(async () => {
    await harness.stop();
  });

  const pathOf = (route) => route.split(' ')[1].replace('{jobId}', job.id).replace('{applicationId}', application.id).replace(/\{\w+\}/g, ID);

  for (const role of ROLES) {
    for (const [action, { route }] of Object.entries(ACTIONS)) {
      it(`${role} / ${action}: offered exactly when the API allows it`, async () => {
        const offered = can(role, action, { userId: session[role].userId, ownerId: job.createdBy });
        const [method] = route.split(' ');
        const res = await session[role].request(method, pathOf(route), { body: method === 'DELETE' ? undefined : bodies[action] || {} });
        if (offered) expect(res.status, `${role} was offered ${action} and the API answered ${res.status}: ${res.text}`).not.toBe(403);
        else expect(res.status, `${role} is not offered ${action} but the API answered ${res.status}`).toBe(403);
      });
    }
  }

  it("the creator of a job is offered job.edit, and someone else's recruiter is not", async () => {
    expect(can('recruiter', 'job.edit', { userId: ownerSession.userId, ownerId: job.createdBy })).toBe(true);
    expect((await ownerSession.request('PATCH', `/jobs/${job.id}`, { body: bodies['job.edit'] })).status).not.toBe(403);
  });
});
