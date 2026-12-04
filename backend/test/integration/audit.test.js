import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// AUD-01 (partial): the actions that matter are written to the audit log, each with who did
// it and what it touched. One test per action, over real HTTP, reading the AuditLog collection
// with the native driver. Status changes are asserted in pipeline.test.js; they are re-checked
// here so this file is the one list of audited actions.
//
// Not covered because the code path does not exist: CHANGING a member's role. The API can
// invite someone with a role and remove a membership, but has no endpoint that edits a role,
// so there is nothing to audit (the invite entry records the role it was given).
const PASSWORD = 'correct-horse-battery';

describe('audit trail (AUD-01)', () => {
  let harness;
  let ObjectId;
  let audit; // native collection
  let admin; // org_admin of the recruiter's org
  let adminSeed;
  let recruiter;
  let recruiterSeed;
  let seeker;
  let seekerSeed;
  let job;

  const entries = (filter) => audit.find(filter).sort({ createdAt: 1 }).toArray();
  const asId = (id) => new ObjectId(String(id));

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    audit = m.connection.collection('auditlogs');

    recruiterSeed = await createUserWithOrg(m, { role: 'recruiter', password: PASSWORD, name: 'Recruiter' });
    seekerSeed = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD, name: 'Seeker' });
    adminSeed = { user: await createUser(m, { password: PASSWORD, name: 'Admin' }), organization: recruiterSeed.organization };
    await createMembership(m, { orgId: recruiterSeed.organization.id, userId: adminSeed.user.id, role: 'org_admin' });

    admin = await login(harness, adminSeed);
    recruiter = await login(harness, recruiterSeed);
    seeker = await login(harness, seekerSeed);

    job = await insertRaw(m, 'Job', {
      orgId: recruiterSeed.organization.id,
      createdBy: recruiterSeed.user.id,
      title: 'Backend Engineer',
      location: 'Remote',
      description: 'Build backend services',
      requirements: { skills: ['go'] },
      status: 'open',
      applicantCount: 0,
    });
  });
  afterAll(async () => {
    await harness.stop();
  });

  it('a sign-in is recorded for the person, with no organization', async () => {
    // beforeAll signed three people in; each left one entry.
    const mine = await entries({ action: 'auth.login', actorUserId: asId(recruiterSeed.user.id) });
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ orgId: null, targetType: 'User' });
    expect(String(mine[0].targetId)).toBe(String(recruiterSeed.user.id));
  });

  it('a failed sign-in is not recorded as a sign-in', async () => {
    const before = await audit.countDocuments({ action: 'auth.login' });
    const res = await harness.request('POST', '/auth/login', { body: { email: seekerSeed.user.email, password: 'wrong-password-123' } });
    expect(res.status).toBe(401);
    expect(await audit.countDocuments({ action: 'auth.login' })).toBe(before);
  });

  it('a password change is recorded', async () => {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD });
    const session = await login(harness, u);
    const res = await session.request('POST', '/users/me/password', { body: { currentPassword: PASSWORD, newPassword: 'another-long-passphrase-1' } });
    expect(res.status).toBe(204);

    const found = await entries({ action: 'auth.password_changed', actorUserId: asId(u.user.id) });
    expect(found).toHaveLength(1);
    expect(found[0].orgId).toBeNull();
  });

  it('a refused password change (wrong current password) is not recorded', async () => {
    const before = await audit.countDocuments({ action: 'auth.password_changed' });
    const res = await seeker.request('POST', '/users/me/password', { body: { currentPassword: 'not-my-password-1', newPassword: 'another-long-passphrase-1' } });
    expect(res.status).toBe(400);
    expect(await audit.countDocuments({ action: 'auth.password_changed' })).toBe(before);
  });

  it('"log out of all devices" is recorded', async () => {
    const u = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD });
    const session = await login(harness, u);
    const res = await session.request('POST', '/auth/logout-all', { headers: { 'x-requested-with': 'XMLHttpRequest' } });
    expect(res.status).toBe(204);

    const found = await entries({ action: 'auth.logout_everywhere', actorUserId: asId(u.user.id) });
    expect(found).toHaveLength(1);
  });

  it('a recruiter opening the candidate list and one candidate is recorded, naming the job and the candidate', async () => {
    const m = harness.mongoose;
    const version = await insertRaw(m, 'ResumeVersion', {
      orgId: seekerSeed.organization.id,
      resumeId: null,
      rawText: null,
      structuredData: { summary: 's', skills: ['go'], experience: [], education: [] },
      security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
    });
    const resume = await insertRaw(m, 'Resume', {
      orgId: seekerSeed.organization.id,
      userId: seekerSeed.user.id,
      title: 'CV',
      source: 'manual',
      status: 'parsed',
      currentVersionId: version._id,
    });
    const application = await insertRaw(m, 'Application', {
      orgId: recruiterSeed.organization.id,
      jobId: job._id,
      candidateUserId: seekerSeed.user.id,
      candidateOrgId: seekerSeed.organization.id,
      resumeId: resume._id,
      status: 'applied',
      statusHistory: [{ from: null, to: 'applied', by: seekerSeed.user.id, at: new Date() }],
    });

    expect((await recruiter.request('GET', `/jobs/${job._id}/candidates`)).status).toBe(200);
    const listed = await entries({ action: 'candidate.list_viewed', actorUserId: asId(recruiterSeed.user.id) });
    expect(listed).toHaveLength(1);
    expect(String(listed[0].targetId)).toBe(String(job._id));
    expect(String(listed[0].orgId)).toBe(String(recruiterSeed.organization.id));

    expect((await recruiter.request('GET', `/candidates/${seekerSeed.user.id}?jobId=${job._id}`)).status).toBe(200);
    const viewed = await entries({ action: 'candidate.viewed', actorUserId: asId(recruiterSeed.user.id) });
    expect(viewed).toHaveLength(1);
    expect(String(viewed[0].targetId)).toBe(String(application._id));
    expect(viewed[0].metadata).toMatchObject({ jobId: String(job._id), candidateUserId: String(seekerSeed.user.id) });

    // A candidate that does not exist is a 404 and leaves no "viewed" entry.
    const missing = await recruiter.request('GET', `/candidates/${new ObjectId()}?jobId=${job._id}`);
    expect(missing.status).toBe(404);
    expect(await entries({ action: 'candidate.viewed', actorUserId: asId(recruiterSeed.user.id) })).toHaveLength(1);

    // And moving the application is recorded too (pipeline.test.js covers the rules).
    const move = await recruiter.request('PATCH', `/jobs/${job._id}/applications/${application._id}/status`, { body: { status: 'screening' } });
    expect(move.status).toBe(200);
    const changed = await entries({ action: 'application.status_changed', targetId: application._id });
    expect(changed).toHaveLength(1);
    expect(changed[0].metadata).toMatchObject({ from: 'applied', to: 'screening' });
    expect(String(changed[0].actorUserId)).toBe(String(recruiterSeed.user.id));
  });

  it('deleting a resume is recorded', async () => {
    const created = await seeker.request('POST', '/resumes', { body: { title: 'To delete', summary: 's', skills: ['go'], experience: [], education: [] } });
    expect(created.status).toBe(201);
    const resumeId = created.body.id;
    expect((await seeker.request('DELETE', `/resumes/${resumeId}`)).status).toBe(204);

    const found = await entries({ action: 'resume.deleted', targetId: asId(resumeId) });
    expect(found).toHaveLength(1);
    expect(String(found[0].actorUserId)).toBe(String(seekerSeed.user.id));
    expect(found[0].targetType).toBe('Resume');
  });

  it('inviting and removing a member are recorded', async () => {
    const m = harness.mongoose;
    const invitee = await createUser(m, { password: PASSWORD, name: 'Invitee' });
    const invite = await admin.request('POST', '/organizations/invites', { body: { email: invitee.email, role: 'recruiter' } });
    expect(invite.status).toBe(201);
    const invited = await entries({ action: 'member.invited', actorUserId: asId(adminSeed.user.id) });
    expect(invited).toHaveLength(1);
    expect(invited[0].metadata).toMatchObject({ role: 'recruiter' });

    const membership = await m.connection.collection('memberships').findOne({ userId: asId(invitee.id), orgId: asId(recruiterSeed.organization.id) });
    expect((await admin.request('DELETE', `/organizations/members/${membership._id}`)).status).toBe(204);
    const removed = await entries({ action: 'member.removed', actorUserId: asId(adminSeed.user.id) });
    expect(removed).toHaveLength(1);
    expect(String(removed[0].targetId)).toBe(String(membership._id));
  });

  it('an audit write that fails never fails the request that caused it', async () => {
    const auditService = require('../../src/modules/audit/audit.service');
    const AuditLog = require('../../src/modules/audit/auditLog.model');
    const original = AuditLog.create;
    AuditLog.create = async () => { throw new Error('audit store down'); };
    try {
      const created = await seeker.request('POST', '/resumes', { body: { title: 'Still works', summary: 's', skills: ['go'], experience: [], education: [] } });
      expect(created.status).toBe(201);
      expect((await seeker.request('DELETE', `/resumes/${created.body.id}`)).status).toBe(204);
      await expect(auditService.record(null, seekerSeed.user.id, 'x.y')).resolves.toBeUndefined();
    } finally {
      AuditLog.create = original;
    }
  });
});
