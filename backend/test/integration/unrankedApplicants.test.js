import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// P2-10: a seeker applies and the recruiter opens Candidates for the job. The applicant must be there whether or not a ranking has been
// run (it said "No candidates yet" and the job page said "1 applicants"), marked as not ranked yet and listed after the ranked ones.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'Build and run backend services with node.js and mongodb for our hiring product.';

describe('applicants who have not been ranked yet', () => {
  let harness;
  let recruiter;
  let job;

  const seeker = async (name) => {
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name });
    await insertRaw(harness.mongoose, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    return login(harness, seed);
  };

  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    recruiter = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' }));
    job = (await recruiter.request('POST', '/jobs', { body: { title: 'Backend engineer', location: 'Berlin', description: DESCRIPTION, status: 'open' } })).body;
  });

  it('lists an applicant before any ranking has run, marked as not ranked', async () => {
    const sam = await seeker('Sam Seeker');
    const application = (await sam.request('POST', `/jobs/${job.id}/apply`)).body;
    const shown = (await recruiter.request('GET', `/jobs/${job.id}/candidates`)).body.items;
    expect(shown).toHaveLength(1);
    expect(shown[0]).toMatchObject({ id: sam.userId, applicationId: application.id, name: 'Sam Seeker', status: 'applied', ranked: false, score: null, rank: null });
  });

  it('does not list a withdrawn applicant', async () => {
    const sam = await seeker('Sam Seeker');
    const application = (await sam.request('POST', `/jobs/${job.id}/apply`)).body;
    await sam.request('POST', `/applications/${application.id}/withdraw`);
    expect((await recruiter.request('GET', `/jobs/${job.id}/candidates`)).body.items).toEqual([]);
  });

  it('puts the unranked after the ranked ones', async () => {
    const sam = await seeker('Sam Seeker');
    const quinn = await seeker('Quinn Seeker');
    const samApplication = (await sam.request('POST', `/jobs/${job.id}/apply`)).body;
    await quinn.request('POST', `/jobs/${job.id}/apply`);
    const { MatchResult } = harness.mongoose.models;
    await MatchResult.collection.insertOne({ orgId: new harness.mongoose.Types.ObjectId(recruiter.orgId), jobId: new harness.mongoose.Types.ObjectId(job.id), applicationId: new harness.mongoose.Types.ObjectId(samApplication.id), candidateUserId: new harness.mongoose.Types.ObjectId(sam.userId), score: 0.8, rank: 1, matchedSkills: ['node.js'], missingSkills: [], createdAt: new Date(), updatedAt: new Date() });
    const shown = (await recruiter.request('GET', `/jobs/${job.id}/candidates`)).body.items;
    expect(shown.map((c) => [c.name, c.ranked])).toEqual([['Sam Seeker', true], ['Quinn Seeker', false]]);
  });
});
