import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// DATA-03. Each multi-write operation runs in one MongoDB transaction. For each one,
// a later step is made to throw (failure injection) and the test reads the database
// with the native driver to prove NOTHING from the earlier steps survived. A
// success-path test next to each shows the same request works when nothing fails.
//
// The stubs replace a method on the same module object the application calls, so
// the app code is the real code; only the one step is forced to fail.
const PASSWORD = 'correct-horse-battery';
const injected = new Error('injected failure');

describe('DATA-03: multi-write operations are atomic (real MongoDB transactions)', () => {
  let harness;
  let db;
  let ObjectId;
  let recruiter;
  let seeker;
  let seekerSession;
  let openJob;
  const repo = {};

  const count = (model, filter = {}) => db(model).countDocuments(filter);

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    db = (name) => m.model(name).collection;
    repo.membership = require('../../src/modules/identity/membership.repository');
    repo.job = require('../../src/modules/jobs/job.repository');
    repo.resume = require('../../src/modules/resumes/resume.repository');

    recruiter = await createUserWithOrg(m, { role: 'org_admin', password: PASSWORD });
    seeker = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD });
    openJob = await insertRaw(m, 'Job', {
      orgId: recruiter.organization.id,
      createdBy: recruiter.user.id,
      title: 'Backend Engineer',
      location: 'Remote',
      employmentType: 'full_time',
      description: 'Build backend services in node.js',
      requirements: { skills: ['node.js'] },
      status: 'open',
      applicantCount: 0,
    });
    seekerSession = await login(harness, seeker);
  });

  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => {
    await harness.stop();
  });

  describe('signup: user + organization + membership + refresh hash', () => {
    const body = (n) => ({ name: 'Ada', email: `ada${n}@atomic.test`, password: 'a-long-enough-password', organizationName: `Org ${n}`, role: 'org_admin' });

    it('a failure creating the membership leaves no user, organization, membership or session', async () => {
      const before = { users: await count('User'), orgs: await count('Organization'), members: await count('Membership'), sessions: await count('Session') };
      vi.spyOn(repo.membership, 'create').mockRejectedValue(injected);

      const res = await harness.request('POST', '/auth/signup', { body: body('fail') });

      expect(res.status).toBe(500);
      expect(await count('User')).toBe(before.users);
      expect(await count('Organization')).toBe(before.orgs);
      expect(await count('Membership')).toBe(before.members);
      expect(await count('Session')).toBe(before.sessions);
      expect(await db('User').findOne({ email: 'adafail@atomic.test' })).toBeNull();
    });

    it('so the same email can sign up again once the fault is gone', async () => {
      const res = await harness.request('POST', '/auth/signup', { body: body('fail') });
      expect(res.status).toBe(201);
      expect(await count('Membership', { userId: new ObjectId(res.body.user.id) })).toBe(1);
      // The sign-in is in the same transaction: one active session for the new user.
      expect(await count('Session', { userId: new ObjectId(res.body.user.id), revokedAt: null })).toBe(1);
    });
  });

  describe('applyToJob: application + applicantCount', () => {
    const seekerResume = async () => {
      const m = harness.mongoose;
      const resume = await insertRaw(m, 'Resume', {
        orgId: seeker.organization.id,
        userId: seeker.user.id,
        title: 'CV',
        source: 'manual',
        status: 'parsed',
      });
      return resume;
    };

    it('a failure incrementing the counter leaves no application and no count change', async () => {
      await seekerResume();
      vi.spyOn(repo.job, 'incrementApplicantCount').mockRejectedValue(injected);

      const res = await seekerSession.request('POST', `/jobs/${openJob._id}/apply`);

      expect(res.status).toBe(500);
      expect(await count('Application', { jobId: openJob._id })).toBe(0);
      expect((await db('Job').findOne({ _id: openJob._id })).applicantCount).toBe(0);
    });

    it('success path: one application and the counter moves by one', async () => {
      const res = await seekerSession.request('POST', `/jobs/${openJob._id}/apply`);

      expect(res.status).toBe(201);
      expect(await count('Application', { jobId: openJob._id })).toBe(1);
      expect((await db('Job').findOne({ _id: openJob._id })).applicantCount).toBe(1);
    });
  });

  describe('createManualResume: resume + version + current-version pointer', () => {
    const payload = { title: 'Atomic CV', summary: 's', skills: ['go'], experience: [], education: [] };

    it('a failure setting the current version leaves no resume and no version', async () => {
      const before = { resumes: await count('Resume'), versions: await count('ResumeVersion') };
      vi.spyOn(repo.resume, 'setCurrentVersion').mockRejectedValue(injected);

      const res = await seekerSession.request('POST', '/resumes', { body: payload });

      expect(res.status).toBe(500);
      expect(await count('Resume')).toBe(before.resumes);
      expect(await count('ResumeVersion')).toBe(before.versions);
    });

    it('success path: a resume with a current version', async () => {
      const res = await seekerSession.request('POST', '/resumes', { body: payload });

      expect(res.status).toBe(201);
      const resume = await db('Resume').findOne({ _id: new ObjectId(res.body.id) });
      expect(resume.status).toBe('parsed');
      expect(await count('ResumeVersion', { _id: resume.currentVersionId })).toBe(1);
    });
  });

  describe('updateResume: new version + pointer', () => {
    let resumeId;
    beforeAll(async () => {
      const res = await seekerSession.request('POST', '/resumes', { body: { title: 'To edit', summary: 'v1', skills: ['go'], experience: [], education: [] } });
      resumeId = res.body.id;
    });

    it('a failure moving the pointer leaves no extra version and the old one current', async () => {
      const before = await db('Resume').findOne({ _id: new ObjectId(resumeId) });
      vi.spyOn(repo.resume, 'setCurrentVersion').mockRejectedValue(injected);

      const res = await seekerSession.request('PATCH', `/resumes/${resumeId}`, { body: { summary: 'v2', title: 'Renamed' } });

      expect(res.status).toBe(500);
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(1);
      const after = await db('Resume').findOne({ _id: new ObjectId(resumeId) });
      expect(String(after.currentVersionId)).toBe(String(before.currentVersionId));
      expect(after.title).toBe('To edit'); // the rename was rolled back too
    });

    it('success path: a second version and the pointer on it', async () => {
      const res = await seekerSession.request('PATCH', `/resumes/${resumeId}`, { body: { summary: 'v2' } });

      expect(res.status).toBe(200);
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(2);
    });
  });

  describe('deleteResume: resume + versions', () => {
    let resumeId;
    beforeAll(async () => {
      const res = await seekerSession.request('POST', '/resumes', { body: { title: 'To delete', skills: [], experience: [], education: [] } });
      resumeId = res.body.id;
    });

    it('a failure deleting the versions leaves the resume in place', async () => {
      vi.spyOn(repo.resume, 'deleteVersionsByResume').mockRejectedValue(injected);

      const res = await seekerSession.request('DELETE', `/resumes/${resumeId}`);

      expect(res.status).toBe(500);
      expect(await count('Resume', { _id: new ObjectId(resumeId) })).toBe(1);
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(1);
    });

    it('success path: both are gone', async () => {
      const res = await seekerSession.request('DELETE', `/resumes/${resumeId}`);

      expect(res.status).toBe(204);
      expect(await count('Resume', { _id: new ObjectId(resumeId) })).toBe(0);
      expect(await count('ResumeVersion', { resumeId: new ObjectId(resumeId) })).toBe(0);
    });
  });
});
