import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// C2: a MongoDB transaction that aborts in the middle of a multi-write step (deleting a resume and its versions).
// Asserted degraded behaviour: the step is all-or-nothing, the caller gets a clean error (not a hang, not a partial
// delete), and a transient abort is retried by the driver without doing the work twice.
describe('Mongo transaction abort mid-step (resume delete)', () => {
  let harness;
  let db;
  let session;
  let user;
  const repo = () => require('../../src/modules/resumes/resume.repository');

  async function seed() {
    const version = await insertRaw(harness.mongoose, 'ResumeVersion', { orgId: user.organization.id, resumeId: null, rawText: null, structuredData: { summary: 's', skills: ['x'], experience: [], education: [] }, security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] } });
    const resume = await insertRaw(harness.mongoose, 'Resume', { orgId: user.organization.id, userId: user.user.id, title: 'CV', source: 'manual', status: 'parsed', currentVersionId: version._id });
    await db('ResumeVersion').updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });
    return resume;
  }
  const counts = async (resume) => ({ resume: await db('Resume').countDocuments({ _id: resume._id }), versions: await db('ResumeVersion').countDocuments({ resumeId: resume._id }) });

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    db = (name) => harness.mongoose.model(name).collection;
    user = await createUserWithOrg(harness.mongoose, { role: 'seeker' });
    session = await login(harness, user);
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(async () => { await harness.stop(); });

  it('a hard abort after the first write: nothing is deleted, the caller gets a 5xx, and a later delete still works', async () => {
    const resume = await seed();
    const real = repo().deleteVersionsByResume;
    vi.spyOn(repo(), 'deleteVersionsByResume').mockImplementation(async (orgId, id, opts) => {
      await real.call(repo(), orgId, id, opts); // the second write happens inside the transaction...
      await opts.session.abortTransaction(); // ...then the transaction is aborted by the server side of the session
      throw new Error('simulated transaction abort');
    });
    const res = await session.request('DELETE', `/resumes/${resume._id}`);
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(res.body).not.toHaveProperty('stack');
    expect(await counts(resume)).toEqual({ resume: 1, versions: 1 }); // rolled back: no half-deleted resume, no orphaned version
    vi.restoreAllMocks();
    const retry = await session.request('DELETE', `/resumes/${resume._id}`);
    expect(retry.status).toBe(204);
    expect(await counts(resume)).toEqual({ resume: 0, versions: 0 });
  });

  it('a transient abort is retried by the driver: the delete succeeds once, with no leftovers', async () => {
    const resume = await seed();
    const real = repo().deleteVersionsByResume;
    let attempts = 0;
    vi.spyOn(repo(), 'deleteVersionsByResume').mockImplementation(async (orgId, id, opts) => {
      attempts += 1;
      if (attempts === 1) {
        // A real driver error carrying the label the driver's transaction helper retries on.
        const err = new harness.mongoose.mongo.MongoServerError({ message: 'simulated write conflict', code: 112 });
        err.addErrorLabel('TransientTransactionError');
        throw err;
      }
      return real.call(repo(), orgId, id, opts);
    });
    const res = await session.request('DELETE', `/resumes/${resume._id}`);
    expect(res.status).toBe(204);
    expect(attempts).toBe(2);
    expect(await counts(resume)).toEqual({ resume: 0, versions: 0 });
  });
});
