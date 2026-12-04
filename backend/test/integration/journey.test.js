import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const JSZip = require('jszip');
const { startHarness } = require('./support/harness');

// The product's golden path, over real HTTP against a real database and a real
// Redis queue, in one test file:
//
//   sign up a recruiter and a seeker -> recruiter posts a job -> seeker creates a
//   resume (manual, and by upload + parse) -> seeker applies -> recruiter runs
//   matching -> candidates are ranked -> recruiter moves the candidate through the
//   pipeline -> the history and the audit trail say what happened.
//
// No worker process runs here. The queue is real: a request adds a real BullMQ job
// to Redis, and this test then takes that job out of the queue itself and runs the
// SAME processor function the worker would, with the job's own data. That keeps the
// test deterministic (no polling for a background process) without faking the queue.
// AI is the deterministic stub, email is the log provider.
const PASSWORD = 'a-long-enough-password';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

describe('golden path: signup -> resume -> apply -> match -> rank -> pipeline', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let db;
  let recruiter;
  let seeker;
  let jobId;

  const as = (user) => (method, path, opts = {}) => harness.request(method, path, { token: user.token, ...opts });
  const rec = (...args) => as(recruiter)(...args);
  const seek = (...args) => as(seeker)(...args);

  async function signup(name, role, organizationName) {
    const email = `${name.toLowerCase().replace(/\W+/g, '.')}@journey.test`;
    const res = await harness.request('POST', '/auth/signup', { body: { name, email, password: PASSWORD, organizationName, role } });
    expect(res.status).toBe(201);
    return { token: res.body.accessToken, id: res.body.user.id, email };
  }

  // Takes the queued job out of the real queue and runs its processor, as the worker would.
  async function runQueued(queueName, predicate, processor) {
    const jobs = await queues[queueName].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active']);
    const job = jobs.find((j) => predicate(j.data));
    expect(job, `a ${queueName} job was queued`).toBeTruthy();
    await processor(job);
    await job.remove().catch(() => {});
    return job.data;
  }

  const aiJobStatus = async (user, id) => (await as(user)('GET', `/ai-jobs/${id}`)).body;

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    db = (name) => harness.mongoose.model(name).collection;
    recruiter = await signup('Rita Recruiter', 'org_admin', 'Journey Hiring Co');
    seeker = await signup('Sam Seeker', 'seeker', 'Sam Personal');
  });
  afterAll(async () => {
    await harness.stop();
  });

  it('1. the recruiter posts an open job', async () => {
    const res = await rec('POST', '/jobs', {
      body: { title: 'Senior React Engineer', location: 'Remote', description: 'Build our product with react, node.js and mongodb. You will lead a small team.', status: 'open' },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: 'Senior React Engineer', status: 'open' });
    jobId = res.body.id;
    // The job's required skills were read from its description.
    expect(res.body.requirements.skills).toEqual(expect.arrayContaining(['react', 'node.js', 'mongodb']));
  });

  it('2. the seeker uploads a DOCX resume; the parse job runs; the resume is parsed', async () => {
    const zip = new JSZip();
    zip.file('word/document.xml', '<w:document><w:p><w:t>Sam Seeker. Frontend engineer. Skills: react, node.js, docker. Built dashboards at Acme.</w:t></w:p></w:document>');
    const file = await zip.generateAsync({ type: 'nodebuffer' });

    // Multipart upload with the form field the API expects: "resume".
    const form = new FormData();
    form.append('resume', new Blob([file], { type: DOCX }), 'sam.docx');
    const res = await fetch(`${harness.baseUrl}/resumes/upload`, { method: 'POST', headers: { authorization: `Bearer ${seeker.token}` }, body: form });
    const body = await res.json();
    expect(res.status).toBe(202);
    expect(body.resumeId).toEqual(expect.any(String));
    // Right after upload the resume exists but is still processing.
    expect((await seek('GET', `/resumes/${body.resumeId}`)).body.status).toBe('processing');

    const resumeParse = require('../../src/queue/processors/resumeParse.processor');
    await runQueued(QUEUE_NAMES.RESUME_PARSE, (d) => d.aiJobId === body.jobId, resumeParse);

    expect((await aiJobStatus(seeker, body.jobId)).status).toBe('done');
    const resume = await seek('GET', `/resumes/${body.resumeId}`);
    expect(resume.body.status).toBe('parsed');
    expect(resume.body.structuredData.skills).toEqual(expect.arrayContaining(['react']));
  });

  it('3. the seeker also builds a resume by hand', async () => {
    const res = await seek('POST', '/resumes', {
      body: {
        title: 'Sam, frontend',
        summary: 'Frontend engineer',
        skills: ['react', 'node.js'],
        experience: [{ title: 'Engineer', company: 'Acme', startDate: '2021' }],
        education: [],
      },
    });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('parsed');
    const list = await seek('GET', '/resumes');
    expect(list.body.items).toHaveLength(2); // the uploaded one and this one
  });

  it('4. the seeker sees the job and applies; applying twice is refused', async () => {
    const matches = await seek('GET', '/jobs/matches');
    expect(matches.status).toBe(200);
    expect(matches.body.items.map((j) => j.id)).toContain(jobId);

    const applied = await seek('POST', `/jobs/${jobId}/apply`);
    expect(applied.status).toBe(201);
    expect(applied.body.status).toBe('applied');

    expect((await seek('POST', `/jobs/${jobId}/apply`)).status).toBe(409);
    expect((await rec('GET', `/jobs/${jobId}`)).body.applicantCount).toBe(1);
  });

  it('5. the recruiter runs matching; the matching and ranking jobs run; the match is stored', async () => {
    const trigger = await rec('POST', `/jobs/${jobId}/match`);
    expect(trigger.status).toBe(202);

    const matching = require('../../src/queue/processors/jobMatching.processor');
    await runQueued(QUEUE_NAMES.JOB_MATCHING, (d) => d.aiJobId === trigger.body.jobId, matching);
    expect((await aiJobStatus(recruiter, trigger.body.jobId)).status).toBe('done');

    // Matching queues the ranking job itself; run it too.
    const ranking = require('../../src/queue/processors/candidateRanking.processor');
    const rankingData = await runQueued(QUEUE_NAMES.CANDIDATE_RANKING, (d) => String(d.jobId) === String(jobId), ranking);
    expect((await aiJobStatus(recruiter, rankingData.aiJobId)).status).toBe('done');
  });

  let applicationId;
  let candidateId;

  it('6. the recruiter sees the ranked candidate with a score, a rank, an application id and a status', async () => {
    const res = await rec('GET', `/jobs/${jobId}/candidates`);
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    const [row] = res.body.items;
    expect(row).toMatchObject({ id: seeker.id, name: 'Sam Seeker', rank: 1, status: 'applied' });
    expect(row.score).toEqual(expect.any(Number));
    expect(row.applicationId).toEqual(expect.any(String));
    applicationId = row.applicationId;
    candidateId = row.id;

    const detail = await rec('GET', `/candidates/${candidateId}?jobId=${jobId}`);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({ applicationId, status: 'applied', name: 'Sam Seeker' });
  });

  it('7. the recruiter moves the candidate through the pipeline, and an illegal move is refused', async () => {
    const url = `/jobs/${jobId}/applications/${applicationId}/status`;

    expect((await rec('PATCH', url, { body: { status: 'hired' } })).status).toBe(409); // cannot skip ahead
    for (const status of ['screening', 'interviewing', 'offered']) {
      const res = await rec('PATCH', url, { body: { status } });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(status);
    }

    // The ranked list and the detail show where the candidate stands now.
    const list = await rec('GET', `/jobs/${jobId}/candidates`);
    expect(list.body.items[0]).toMatchObject({ applicationId, status: 'offered' });
  });

  it('8. the history records every step and who took it, and the audit log has one entry per change', async () => {
    const detail = await rec('GET', `/candidates/${candidateId}?jobId=${jobId}`);
    const history = detail.body.statusHistory;
    expect(history.map((h) => [h.from, h.to])).toEqual([
      [null, 'applied'],
      ['applied', 'screening'],
      ['screening', 'interviewing'],
      ['interviewing', 'offered'],
    ]);
    expect(history[0].by).toBe(seeker.id); // the candidate applied
    expect(history.slice(1).every((h) => h.by === recruiter.id)).toBe(true); // the recruiter moved it
    expect(history.every((h) => !Number.isNaN(Date.parse(h.at)))).toBe(true);

    const audit = await db('AuditLog').find({ action: 'application.status_changed' }).sort({ createdAt: 1 }).toArray();
    expect(audit.map((a) => [a.metadata.from, a.metadata.to])).toEqual([
      ['applied', 'screening'],
      ['screening', 'interviewing'],
      ['interviewing', 'offered'],
    ]);
    expect(audit.every((a) => String(a.actorUserId) === recruiter.id && a.metadata.jobId === jobId)).toBe(true);
  });

  it('9. the seeker cannot move their own application, and cannot delete the resume it uses', async () => {
    const url = `/jobs/${jobId}/applications/${applicationId}/status`;
    expect((await seek('PATCH', url, { body: { status: 'hired' } })).status).toBe(403);

    const appDoc = await db('Application').findOne({});
    const resumeRes = await seek('DELETE', `/resumes/${appDoc.resumeId}`);
    expect(resumeRes.status).toBe(409); // an application still points at it
  });
});
