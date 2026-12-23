import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg } = require('./support/factories');
const { login } = require('./support/session');

// Audit round 2, B1: POST /resumes/:id/review answered 500 for any resume with an experience or an education entry, because the
// masking walked a Mongoose subdocument (circular). The tests that existed passed plain objects. These send a REALISTIC full resume
// over HTTP, so what the controller reads from the database (documents, ObjectIds, Dates) is what the AI features get, and they go
// through every AI feature with the stub provider: nothing may answer 5xx, and every queued job must end `done`.
const PASSWORD = 'correct-horse-battery';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const REALISTIC = {
  title: 'Data engineer resume',
  summary: 'Data engineer with six years building Python and SQL pipelines for retail analytics.',
  skills: ['Python', 'SQL', 'Airflow', 'Docker'],
  experience: [
    { title: 'Senior Data Engineer', company: 'Northwind Analytics', startDate: '2020-02', endDate: '2024-06', description: 'Built ETL in Python and Airflow; cut the nightly load from 6 h to 90 min.' },
    { title: 'Data Engineer', company: 'Contoso Retail', startDate: '2017-07', endDate: '2020-01', description: 'Wrote SQL models and dashboards for the merchandising team.' },
  ],
  education: [{ school: 'University of Leeds', degree: 'BSc Computer Science', year: '2016' }],
};

describe('a realistic resume through every AI feature (audit round 2, B1)', () => {
  let harness;
  let seeker;
  let recruiter;
  let workers;

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const { startAiWorkers } = require('../../src/queue/workers/aiWorker');
    workers = startAiWorkers();
    seeker = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name: 'Priya Natarajan' }));
    recruiter = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Recruiter' }));
  });
  afterAll(async () => {
    await Promise.all((workers || []).map((w) => w.close(true).catch(() => {})));
    await harness.stop();
  });

  async function settle(ms = 30000) {
    const jobs = harness.mongoose.connection.collection('aijobs');
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if ((await jobs.countDocuments({ status: { $in: ['queued', 'processing'] } })) === 0) return;
      await sleep(250);
    }
    throw new Error('AI jobs did not settle');
  }
  const create = async (body) => {
    const res = await seeker.request('POST', '/resumes', { body });
    expect(res.status).toBe(201);
    return res.body.id;
  };

  describe('POST /resumes/:id/review', () => {
    it.each([
      ['an experience entry', { experience: REALISTIC.experience, education: [] }],
      ['an education entry', { experience: [], education: REALISTIC.education }],
      ['both', { experience: REALISTIC.experience, education: REALISTIC.education }],
    ])('answers 200 with suggestions for a resume with %s', async (_label, parts) => {
      const id = await create({ ...REALISTIC, ...parts });
      const res = await seeker.request('POST', `/resumes/${id}/review`);
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.suggestions)).toBe(true);
    });
  });

  it('no AI feature answers 5xx for a full resume, and every queued job ends done', async () => {
    const resumeId = await create(REALISTIC);
    const statuses = {};
    const record = (name, res) => {
      statuses[name] = res.status;
      return res;
    };

    record('review', await seeker.request('POST', `/resumes/${resumeId}/review`));
    const job = record('job', await recruiter.request('POST', '/jobs', { body: { title: 'Data Engineer', description: 'Build Python and SQL pipelines for analytics.', requiredSkills: ['Python', 'SQL'], status: 'open' } }));
    const jobId = job.body.id;
    await settle();

    record('ats-score', await seeker.request('POST', `/resumes/${resumeId}/ats-score`, { body: { jobId } }));
    record('apply', await seeker.request('POST', `/jobs/${jobId}/apply`, { body: {} }));
    await settle();
    record('match', await recruiter.request('POST', `/jobs/${jobId}/match`));
    await settle();
    const cands = record('candidates', await recruiter.request('GET', `/jobs/${jobId}/candidates`));
    const candidateId = (cands.body.candidates || cands.body.items || cands.body)[0]?.candidateId;
    if (candidateId) record('candidate-summary', await recruiter.request('POST', `/jobs/${jobId}/candidates/${candidateId}/summary`));
    record('candidate-search', await recruiter.request('GET', `/candidates/search?q=${encodeURIComponent('python engineer')}&jobId=${jobId}`));
    record('seeker-matches', await seeker.request('GET', '/jobs/matches'));
    record('seeker-match-one', await seeker.request('GET', `/jobs/${jobId}/match`));
    record('skill-gap', await seeker.request('GET', '/coaching/skill-gap?targetRole=Senior%20Data%20Engineer'));
    record('learning-recommendations', await seeker.request('GET', '/learning/recommendations'));
    record('learning-plan', await seeker.request('POST', '/learning/plans', { body: {} }));
    record('interview', await seeker.request('POST', '/interviews/generate', { body: { targetRole: 'Data Engineer', interviewType: 'technical' } }));
    const session = record('coach-session', await seeker.request('POST', '/coaching/sessions'));
    record('coach-message', await seeker.request('POST', `/coaching/sessions/${session.body.id}/messages`, { body: { message: 'How do I move into machine learning?' } }));
    await settle();

    const fiveHundreds = Object.entries(statuses).filter(([, status]) => status >= 500);
    expect(fiveHundreds, JSON.stringify(statuses)).toEqual([]);
    const failed = await harness.mongoose.connection.collection('aijobs').find({ status: { $nin: ['done'] } }).project({ type: 1, status: 1, error: 1 }).toArray();
    expect(failed, JSON.stringify(failed)).toEqual([]);
  });
});
