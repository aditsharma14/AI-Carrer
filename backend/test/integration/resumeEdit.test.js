import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// PATCH and DELETE /resumes/:resumeId against a real database.
//   - an edit writes a NEW ResumeVersion and never changes an old one;
//   - DELETE is refused with 409 while any application points at the resume;
//   - tenant B (and another seeker in the same tenant) cannot touch tenant A's resume;
//   - a role without resume permissions is refused.
const PASSWORD = 'correct-horse-battery';
const manualResume = (title = 'Backend resume') => ({
  title,
  summary: 'original summary',
  skills: ['go', 'node.js'],
  experience: [{ title: 'Developer', company: 'Acme', startDate: '2020' }],
  education: [],
});

describe('resume edit and delete over real HTTP', () => {
  let harness;
  let db;
  let seekerA;
  let seekerB;
  let recruiter;
  let seekerAUser;

  const versionsOf = (resumeId) => db('ResumeVersion').find({ resumeId: new harness.mongoose.Types.ObjectId(resumeId) }).sort({ createdAt: 1 }).toArray();
  const resumeDoc = (resumeId) => db('Resume').findOne({ _id: new harness.mongoose.Types.ObjectId(resumeId) });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    db = (name) => m.model(name).collection;
    seekerAUser = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD, name: 'Seeker A' });
    const seekerBUser = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD, name: 'Seeker B' });
    const recruiterUser = await createUserWithOrg(m, { role: 'recruiter', password: PASSWORD, name: 'Recruiter' });
    seekerA = await login(harness, seekerAUser);
    seekerB = await login(harness, seekerBUser);
    recruiter = await login(harness, recruiterUser);
  });
  afterAll(async () => {
    await harness.stop();
  });

  async function createResume(title) {
    const res = await seekerA.request('POST', '/resumes', { body: manualResume(title) });
    expect(res.status).toBe(201);
    return res.body.id;
  }

  describe('PATCH /resumes/:resumeId', () => {
    it('an edit writes a new version, points the resume at it, and leaves the old version untouched', async () => {
      const id = await createResume('Edit me');
      const [first] = await versionsOf(id);

      const res = await seekerA.request('PATCH', `/resumes/${id}`, { body: { summary: 'edited summary', skills: ['rust'] } });

      expect(res.status).toBe(200);
      expect(res.body.structuredData.summary).toBe('edited summary');
      expect(res.body.structuredData.skills).toEqual(['rust']);
      expect(res.body.structuredData.experience).toHaveLength(1); // not mentioned, so kept

      const versions = await versionsOf(id);
      expect(versions).toHaveLength(2);
      // The first version is byte-for-byte what it was.
      expect(versions[0]).toEqual(first);
      expect(versions[0].structuredData.summary).toBe('original summary');
      expect(versions[1].structuredData.summary).toBe('edited summary');
      expect(String((await resumeDoc(id)).currentVersionId)).toBe(String(versions[1]._id));

      // And a read through the API returns the new content.
      const read = await seekerA.request('GET', `/resumes/${id}`);
      expect(read.body.structuredData.summary).toBe('edited summary');
    });

    it('a title-only edit renames the resume and creates no version', async () => {
      const id = await createResume('Old name');
      const res = await seekerA.request('PATCH', `/resumes/${id}`, { body: { title: 'New name' } });
      expect(res.status).toBe(200);
      expect(res.body.title).toBe('New name');
      expect(await versionsOf(id)).toHaveLength(1);
    });

    it('an empty body and an invalid field are refused with 400 and change nothing', async () => {
      const id = await createResume('Validate me');
      expect((await seekerA.request('PATCH', `/resumes/${id}`, { body: {} })).status).toBe(400);
      expect((await seekerA.request('PATCH', `/resumes/${id}`, { body: { title: '' } })).status).toBe(400);
      expect((await seekerA.request('PATCH', `/resumes/${id}`, { body: { experience: [{ title: 'only a title' }] } })).status).toBe(400);
      expect(await versionsOf(id)).toHaveLength(1);
      expect((await resumeDoc(id)).title).toBe('Validate me');
    });

    it('a resume that does not exist is 404', async () => {
      const res = await seekerA.request('PATCH', `/resumes/${new harness.mongoose.Types.ObjectId()}`, { body: { title: 'x' } });
      expect(res.status).toBe(404);
    });

    it("tenant B cannot edit tenant A's resume: 404, and nothing changes", async () => {
      const id = await createResume('Private');
      const res = await seekerB.request('PATCH', `/resumes/${id}`, { orgId: seekerB.orgId, body: { title: 'hijacked', summary: 'hijacked' } });
      expect(res.status).toBe(404);
      expect((await resumeDoc(id)).title).toBe('Private');
      expect(await versionsOf(id)).toHaveLength(1);
    });

    it("tenant B naming tenant A's organization in X-Org-Id is refused (403) and changes nothing", async () => {
      const id = await createResume('Private 2');
      const res = await seekerB.request('PATCH', `/resumes/${id}`, { orgId: seekerAUser.organization.id, body: { title: 'hijacked' } });
      expect(res.status).toBe(403);
      expect((await resumeDoc(id)).title).toBe('Private 2');
    });

    it("another user in the SAME organization cannot edit someone else's resume (404)", async () => {
      const id = await createResume('Mine only');
      const colleague = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD });
      // Put the colleague into seeker A's organization as a second seeker.
      await db('Membership').insertOne({
        orgId: seekerAUser.organization.id,
        userId: colleague.user.id,
        role: 'seeker',
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const asColleague = await login(harness, { user: colleague.user, organization: seekerAUser.organization });
      const res = await asColleague.request('PATCH', `/resumes/${id}`, { body: { title: 'taken' } });
      expect(res.status).toBe(404);
      expect((await resumeDoc(id)).title).toBe('Mine only');
    });

    it('a role without resume permissions (recruiter) is refused with 403', async () => {
      const id = await createResume('Recruiter cannot');
      const res = await recruiter.request('PATCH', `/resumes/${id}`, { body: { title: 'x' } });
      expect(res.status).toBe(403);
    });

    it('without a token it is 401', async () => {
      const id = await createResume('Anon');
      expect((await harness.request('PATCH', `/resumes/${id}`, { body: { title: 'x' } })).status).toBe(401);
    });
  });

  describe('DELETE /resumes/:resumeId', () => {
    it('deletes the resume and every one of its versions', async () => {
      const id = await createResume('Delete me');
      await seekerA.request('PATCH', `/resumes/${id}`, { body: { summary: 'v2' } });
      expect(await versionsOf(id)).toHaveLength(2);

      const res = await seekerA.request('DELETE', `/resumes/${id}`);

      expect(res.status).toBe(204);
      expect(await resumeDoc(id)).toBeNull();
      expect(await versionsOf(id)).toHaveLength(0);
      expect((await seekerA.request('GET', `/resumes/${id}`)).status).toBe(404);
    });

    it('is refused with 409 while an application points at the resume, and nothing is deleted', async () => {
      const id = await createResume('Applied with this');
      const recruiterUser = await createUserWithOrg(harness.mongoose, { role: 'org_admin' });
      const job = await insertRaw(harness.mongoose, 'Job', {
        orgId: recruiterUser.organization.id,
        createdBy: recruiterUser.user.id,
        title: 'Open job',
        description: 'A job description that is long enough',
        requirements: { skills: ['go'] },
        status: 'open',
        applicantCount: 0,
      });
      const apply = await seekerA.request('POST', `/jobs/${job._id}/apply`);
      expect(apply.status).toBe(201);

      const res = await seekerA.request('DELETE', `/resumes/${id}`);

      expect(res.status).toBe(409);
      expect(await resumeDoc(id)).not.toBeNull();
      expect(await versionsOf(id)).toHaveLength(1);
    });

    it("tenant B cannot delete tenant A's resume: 404, and it still exists", async () => {
      const id = await createResume('Do not delete');
      const res = await seekerB.request('DELETE', `/resumes/${id}`, { orgId: seekerB.orgId });
      expect(res.status).toBe(404);
      expect(await resumeDoc(id)).not.toBeNull();
      expect(await versionsOf(id)).toHaveLength(1);
    });

    it('a role without resume permissions (recruiter) is refused with 403 and nothing is deleted', async () => {
      const id = await createResume('Recruiter cannot delete');
      expect((await recruiter.request('DELETE', `/resumes/${id}`)).status).toBe(403);
      expect(await resumeDoc(id)).not.toBeNull();
    });
  });
});
