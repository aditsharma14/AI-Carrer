import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// PATCH /jobs/:jobId/applications/:applicationId/status against a real database:
// the transition map, the history, the audit entry, tenant isolation, permissions,
// and a race between two recruiters.
const PASSWORD = 'correct-horse-battery';

describe('hiring pipeline: moving an application between stages', () => {
  let harness;
  let ObjectId;
  let db;
  let recruiter; // recruiter in organization R
  let recruiterUser;
  let outsider; // org_admin of a different organization
  let seeker;
  let manager; // hiring_manager in organization R
  let job;
  let otherJob;
  let seekerUserRecord;

  const statusUrl = (jobId, applicationId) => `/jobs/${jobId}/applications/${applicationId}/status`;
  const appDoc = (id) => db('Application').findOne({ _id: new ObjectId(id) });
  const auditFor = (applicationId) => db('AuditLog').find({ action: 'application.status_changed', targetId: new ObjectId(applicationId) }).toArray();
  const move = (client, applicationId, status, jobId = job._id) => client.request('PATCH', statusUrl(jobId, applicationId), { body: { status } });

  // Logins are rate limited (20 per file), so most tests seed their application with
  // the native driver: a fresh candidate in their own organization, with a resume,
  // whose application starts the history exactly as the apply endpoint does.
  async function newApplication(targetJob = job, existing) {
    const m = harness.mongoose;
    const candidate = existing || (await createUserWithOrg(m, { role: 'seeker', password: PASSWORD }));
    const version = await insertRaw(m, 'ResumeVersion', {
      orgId: candidate.organization.id,
      resumeId: null,
      rawText: null,
      structuredData: { summary: 's', skills: ['go'], experience: [], education: [] },
      security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
    });
    const resume = await insertRaw(m, 'Resume', {
      orgId: candidate.organization.id,
      userId: candidate.user.id,
      title: 'CV',
      source: 'manual',
      status: 'parsed',
      currentVersionId: version._id,
    });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    const application = await insertRaw(m, 'Application', {
      orgId: recruiterUser.organization.id,
      jobId: targetJob._id,
      candidateUserId: candidate.user.id,
      candidateOrgId: candidate.organization.id,
      resumeId: resume._id,
      status: 'applied',
      statusHistory: [{ from: null, to: 'applied', by: candidate.user.id, at: new Date() }],
    });
    return { applicationId: String(application._id), candidate };
  }

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    ObjectId = m.Types.ObjectId;
    db = (name) => m.model(name).collection;

    recruiterUser = await createUserWithOrg(m, { role: 'recruiter', password: PASSWORD, name: 'Recruiter R' });
    const outsiderUser = await createUserWithOrg(m, { role: 'org_admin', password: PASSWORD, name: 'Outsider' });
    const seekerUser = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD, name: 'Seeker' });
    const managerUser = await createUserWithOrg(m, { role: 'hiring_manager', password: PASSWORD, name: 'Manager' });
    // The hiring manager belongs to the recruiter's organization too.
    await db('Membership').updateOne({ userId: managerUser.user.id }, { $set: { orgId: recruiterUser.organization.id } });
    seekerUserRecord = seekerUser;

    recruiter = await login(harness, recruiterUser);
    outsider = await login(harness, outsiderUser);
    seeker = await login(harness, seekerUser);
    manager = await login(harness, { user: managerUser.user, organization: recruiterUser.organization });

    const openJob = (title) =>
      insertRaw(m, 'Job', {
        orgId: recruiterUser.organization.id,
        createdBy: recruiterUser.user.id,
        title,
        location: 'Remote',
        description: `${title}: build and run backend services`,
        requirements: { skills: ['go'] },
        status: 'open',
        applicantCount: 0,
      });
    job = await openJob('Backend Engineer');
    otherJob = await openJob('Frontend Engineer');
  });
  afterAll(async () => {
    await harness.stop();
  });

  it('applying over HTTP starts the history: one entry, null -> applied, by the candidate', async () => {
    const candidate = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD });
    const session = await login(harness, candidate);
    expect((await session.request('POST', '/resumes', { body: { title: 'CV', summary: 's', skills: ['go'], experience: [], education: [] } })).status).toBe(201);

    const applied = await session.request('POST', `/jobs/${job._id}/apply`);

    expect(applied.status).toBe(201);
    const doc = await appDoc(applied.body.id);
    expect(doc.status).toBe('applied');
    expect(doc.statusHistory).toHaveLength(1);
    expect(doc.statusHistory[0]).toMatchObject({ from: null, to: 'applied' });
    expect(String(doc.statusHistory[0].by)).toBe(String(candidate.user.id));
  });

  it('a recruiter moves an application forward: 200, new status, history, and an audit entry', async () => {
    const { applicationId } = await newApplication();

    const res = await move(recruiter, applicationId, 'screening');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: applicationId, jobId: String(job._id), status: 'screening' });
    expect(res.body.statusHistory.map((h) => [h.from, h.to])).toEqual([[null, 'applied'], ['applied', 'screening']]);
    expect(res.body.statusHistory[1].by).toBe(recruiter.userId);

    const doc = await appDoc(applicationId);
    expect(doc.status).toBe('screening');
    expect(doc.statusHistory).toHaveLength(2);

    const audit = await auditFor(applicationId);
    expect(audit).toHaveLength(1);
    expect(String(audit[0].orgId)).toBe(String(recruiterUser.organization.id));
    expect(String(audit[0].actorUserId)).toBe(recruiter.userId);
    expect(audit[0].metadata).toEqual({ jobId: String(job._id), from: 'applied', to: 'screening' });
  });

  it('walks the whole pipeline to hired, then refuses any further change (final)', async () => {
    const { applicationId } = await newApplication();
    for (const status of ['screening', 'interviewing', 'offered', 'hired']) {
      expect((await move(recruiter, applicationId, status)).status).toBe(200);
    }
    const doc = await appDoc(applicationId);
    expect(doc.statusHistory.map((h) => h.to)).toEqual(['applied', 'screening', 'interviewing', 'offered', 'hired']);
    expect(await auditFor(applicationId)).toHaveLength(4);

    const after = await move(recruiter, applicationId, 'rejected');
    expect(after.status).toBe(409);
    expect((await appDoc(applicationId)).status).toBe('hired');
  });

  it('rejection is allowed from a non-final stage and is final', async () => {
    const { applicationId } = await newApplication();
    await move(recruiter, applicationId, 'screening');
    expect((await move(recruiter, applicationId, 'rejected')).status).toBe(200);
    expect((await move(recruiter, applicationId, 'screening')).status).toBe(409);
  });

  describe('illegal transitions are refused with 409 and change nothing', () => {
    it('skipping a stage (applied -> hired, applied -> offered)', async () => {
      const { applicationId } = await newApplication();
      for (const status of ['hired', 'offered', 'interviewing']) {
        const res = await move(recruiter, applicationId, status);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('CONFLICT');
        expect(res.body.message).toContain('screening, rejected');
      }
      const doc = await appDoc(applicationId);
      expect(doc.status).toBe('applied');
      expect(doc.statusHistory).toHaveLength(1);
      expect(await auditFor(applicationId)).toHaveLength(0);
    });

    it('moving to the status it already has', async () => {
      const { applicationId } = await newApplication();
      expect((await move(recruiter, applicationId, 'applied')).status).toBe(409);
    });

    it('going backwards', async () => {
      const { applicationId } = await newApplication();
      await move(recruiter, applicationId, 'screening');
      expect((await move(recruiter, applicationId, 'applied')).status).toBe(409);
      expect((await appDoc(applicationId)).status).toBe('screening');
    });
  });

  it('a status that is not in the enum is a 400 from the validator, and nothing changes', async () => {
    const { applicationId } = await newApplication();
    for (const body of [{ status: 'promoted' }, {}, { status: 5 }]) {
      const res = await recruiter.request('PATCH', statusUrl(job._id, applicationId), { body });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_REQUEST');
    }
    expect((await appDoc(applicationId)).status).toBe('applied');
  });

  it('two recruiters sending the same move at once: exactly one wins, the other gets 409, history stays consistent', async () => {
    const { applicationId } = await newApplication();
    const [a, b] = await Promise.all([move(recruiter, applicationId, 'screening'), move(recruiter, applicationId, 'screening')]);

    // Whether the second request reads before or after the first commits, it cannot succeed:
    // either 'screening -> screening' is illegal, or the compare-and-set matches nothing.
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const doc = await appDoc(applicationId);
    expect(doc.statusHistory).toHaveLength(2);
    expect(doc.status).toBe('screening');
    expect(await auditFor(applicationId)).toHaveLength(1);
  });

  describe('isolation and permissions', () => {
    it("tenant B (an org_admin elsewhere) cannot move tenant A's application: 404, and nothing changes or is audited", async () => {
      const { applicationId } = await newApplication();
      const before = await appDoc(applicationId);

      const res = await move(outsider, applicationId, 'screening');

      expect(res.status).toBe(404);
      expect(await appDoc(applicationId)).toEqual(before);
      expect(await auditFor(applicationId)).toHaveLength(0);
    });

    it("tenant B naming tenant A's organization in X-Org-Id is refused (403)", async () => {
      const { applicationId } = await newApplication();
      const res = await outsider.request('PATCH', statusUrl(job._id, applicationId), {
        orgId: recruiterUser.organization.id,
        body: { status: 'screening' },
      });
      expect(res.status).toBe(403);
      expect((await appDoc(applicationId)).status).toBe('applied');
    });

    it("an application under a different job than the URL names is 404, even in the same organization", async () => {
      const { applicationId } = await newApplication();
      const res = await move(recruiter, applicationId, 'screening', otherJob._id);
      expect(res.status).toBe(404);
      expect((await appDoc(applicationId)).status).toBe('applied');
    });

    it('an application that does not exist is 404', async () => {
      expect((await move(recruiter, new ObjectId(), 'screening')).status).toBe(404);
    });

    it('the candidate cannot change their own status (seeker role): 403', async () => {
      const { applicationId } = await newApplication(otherJob, seekerUserRecord);
      const res = await seeker.request('PATCH', statusUrl(otherJob._id, applicationId), { body: { status: 'screening' } });
      expect(res.status).toBe(403);
      expect((await appDoc(applicationId)).status).toBe('applied');
    });

    it('a hiring manager (candidate:view and candidate:rank only) is refused: 403', async () => {
      const { applicationId } = await newApplication();
      expect((await move(manager, applicationId, 'screening')).status).toBe(403);
      expect((await appDoc(applicationId)).status).toBe('applied');
    });

    it('without a token it is 401', async () => {
      const { applicationId } = await newApplication();
      const res = await harness.request('PATCH', statusUrl(job._id, applicationId), { body: { status: 'screening' } });
      expect(res.status).toBe(401);
    });
  });

  describe('ranked candidate list and candidate detail carry the application id and status', () => {
    it('GET /jobs/:jobId/candidates and GET /candidates/:id?jobId= include applicationId, status (and history on detail)', async () => {
      const { applicationId, candidate } = await newApplication();
      await insertRaw(harness.mongoose, 'MatchResult', {
        orgId: recruiterUser.organization.id,
        jobId: job._id,
        applicationId: new ObjectId(applicationId),
        candidateUserId: candidate.user.id,
        score: 88,
        matchedSkills: ['go'],
        gapSkills: [],
        rank: 1,
      });
      await move(recruiter, applicationId, 'screening');

      const list = await recruiter.request('GET', `/jobs/${job._id}/candidates`);
      expect(list.status).toBe(200);
      const row = list.body.items.find((r) => r.applicationId === applicationId);
      expect(row).toMatchObject({ id: String(candidate.user.id), applicationId, status: 'screening', score: 88 });

      const detail = await recruiter.request('GET', `/candidates/${candidate.user.id}?jobId=${job._id}`);
      expect(detail.status).toBe(200);
      expect(detail.body).toMatchObject({ applicationId, status: 'screening' });
      expect(detail.body.statusHistory.map((h) => h.to)).toEqual(['applied', 'screening']);
    });

    it("tenant B cannot read tenant A's candidate list or detail through these endpoints", async () => {
      const { applicationId, candidate } = await newApplication();
      const list = await outsider.request('GET', `/jobs/${job._id}/candidates`);
      expect(JSON.stringify(list.body)).not.toContain(applicationId);
      const detail = await outsider.request('GET', `/candidates/${candidate.user.id}?jobId=${job._id}`);
      expect(detail.status).toBe(404);
    });
  });

  it('the seeker role is unaffected by the new route: it cannot reach any pipeline data', async () => {
    expect((await seeker.request('GET', `/jobs/${job._id}/candidates`)).status).toBe(403);
  });
});
