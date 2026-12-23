import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';

const require = createRequire(import.meta.url);

// Audit round 2, items 1, 3 and 5: what each AI call REALLY sends. A real HTTP fake of the model provider and of the embedding provider
// records every request body on the wire while the real API and the real workers run on real MongoDB and Redis. Synthetic people only.
// Every claim in docs/PRIVACY_FLOWS.md about what leaves is checked here with contact details planted in EVERY field of the resume
// (summary, skills, an experience description, a degree, the text of an uploaded file). With WIRE_CAPTURE_OUT set, the capture is saved.
const { PII, CONTACT, sleep, UPLOADED, modelReply, docx } = require('./support/wireFixtures');
let fake;
const captured = [];
let phase = 'boot';

// This file overrides process.env for its own run. Under a pool where several files share one worker process (vmForks), the override
// would leak into later files (AI_SERVICE_URL='' made the service-pass files see no service), so every key it touches is saved here
// and put back in afterAll, unset keys included.
const OVERRIDDEN = ['AI_PROVIDER', 'GROQ_API_KEY', 'EMBEDDING_PROVIDER', 'HF_TOKEN', 'AI_SERVICE_URL', ...['MATCH', 'RETRIEVAL', 'LLM', 'PARSE', 'COACH', 'AGENT'].map((f) => `AI_SERVICE_${f}`), 'RATE_LIMIT_AI_MAX', 'RATE_LIMIT_GENERAL_MAX'];
const savedEnv = Object.fromEntries(OVERRIDDEN.map((k) => [k, process.env[k]]));
const restoreEnv = () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};

// Order matters: the app reads these when it is first required, which is inside startHarness below.
process.env.AI_PROVIDER = 'groq';
process.env.GROQ_API_KEY = 'fake-not-a-key';
process.env.EMBEDDING_PROVIDER = 'huggingface';
process.env.HF_TOKEN = 'fake-not-a-token';
process.env.AI_SERVICE_URL = ''; // this file is about the JavaScript path, whatever the pass; the Python path has its own file
for (const flag of ['MATCH', 'RETRIEVAL', 'LLM', 'PARSE', 'COACH', 'AGENT']) process.env[`AI_SERVICE_${flag}`] = 'false';
process.env.RATE_LIMIT_AI_MAX = '100000';
process.env.RATE_LIMIT_GENERAL_MAX = '100000';

describe('what the AI calls send on the wire', () => {
  let harness;
  let workers;
  let seeker;
  let recruiter;

  beforeAll(async () => {
    fake = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => {
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          body = raw;
        }
        captured.push({ phase, url: req.url, body });
        res.setHeader('content-type', 'application/json');
        if (req.url.startsWith('/embed')) {
          const inputs = Array.isArray(body?.inputs) ? body.inputs : [body?.inputs];
          return res.end(JSON.stringify(inputs.map(() => Array.from({ length: 384 }, (_, i) => Math.sin(i + 1)))));
        }
        let content;
        try {
          content = modelReply(body.messages ?? []);
        } catch {
          content = JSON.stringify({ reply: 'ok' });
        }
        res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
      });
    });
    await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
    const port = fake.address().port;
    process.env.GROQ_BASE_URL = `http://127.0.0.1:${port}/v1`;
    process.env.HF_EMBEDDING_URL = `http://127.0.0.1:${port}/embed`;

    const { startHarness } = require('./support/harness');
    const { createUserWithOrg } = require('./support/factories');
    const { login } = require('./support/session');
    harness = await startHarness();
    await harness.reset();
    const { startAiWorkers } = require('../../src/queue/workers/aiWorker');
    workers = startAiWorkers();
    seeker = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'seeker', name: PII.name, email: PII.email }));
    recruiter = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'org_admin', name: 'Hiring Lead' }));
  }, 120000);

  afterAll(async () => {
    try {
      if (process.env.WIRE_CAPTURE_OUT) fs.writeFileSync(process.env.WIRE_CAPTURE_OUT, `${JSON.stringify(captured, null, 1)}\n`);
      await Promise.all((workers || []).map((w) => w.close(true).catch(() => {})));
      await new Promise((resolve) => fake.close(resolve));
      await harness.stop();
    } finally {
      restoreEnv();
    }
  });

  const settle = async (ms = 30000) => {
    const jobs = harness.mongoose.connection.collection('aijobs');
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if ((await jobs.countDocuments({ status: { $in: ['queued', 'processing'] } })) === 0) return;
      await sleep(250);
    }
    throw new Error('AI jobs did not settle');
  };
  // The matching job queues its candidate-ranking job in onDone, AFTER the matching row is already 'done', so settle() can return in that
  // gap and the ranking job's calls (the recruiter's candidate summaries, which carry the name by design) would be recorded under whatever
  // phase the test is in by then. Wait until this job's ranking row exists and every job has finished.
  const settleRankingOf = async (forJobId, ms = 30000) => {
    const jobs = harness.mongoose.connection.collection('aijobs');
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if ((await jobs.countDocuments({ type: 'candidate-ranking', 'payload.jobId': String(forJobId) })) > 0) return settle(Math.max(1000, end - Date.now()));
      await sleep(100);
    }
    throw new Error('no candidate-ranking job was queued for the matched job');
  };
  const sentIn = (name) => captured.filter((c) => c.phase === name);
  const text = (calls) => JSON.stringify(calls.map((c) => c.body));
  const leaks = (calls, secrets = CONTACT) => secrets.filter((s) => text(calls).includes(s));

  it('an uploaded resume: the parser gets the text with email, phone, address and links replaced, and says what it keeps', async () => {
    phase = 'upload-parse';
    const form = new FormData();
    form.append('resume', new Blob([await docx(UPLOADED)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'cv.docx');
    const res = await fetch(`${harness.baseUrl}/resumes/upload`, { method: 'POST', headers: { authorization: `Bearer ${seeker.token}`, 'x-org-id': String(seeker.orgId) }, body: form });
    expect(res.status).toBe(202);
    await settle();
    const parse = sentIn('upload-parse').filter((c) => c.url.includes('chat'));
    expect(parse.length).toBeGreaterThan(0);
    expect(leaks(parse)).toEqual([]);
    expect(text(parse)).toContain('Priya Natarajan'); // by design: the parser needs the name and the years (PRIVACY_FLOWS.md)
    expect(text(parse)).toContain('[ADDRESS]');
    // and the embedding that follows the parse carries none of it, the name included
    const embeds = sentIn('upload-parse').filter((c) => c.url.startsWith('/embed'));
    expect(embeds.length).toBeGreaterThan(0);
    expect(leaks(embeds, [...CONTACT, PII.name])).toEqual([]);
  });

  let resumeId;
  let jobId;
  it('a hand-written resume with contact details in every field: embedding, retrieval and review send none of them', async () => {
    phase = 'manual-resume';
    const created = await seeker.request('POST', '/resumes', {
      body: {
        title: 'Data engineer',
        summary: `${PII.name}. Write to ${PII.email} or call ${PII.phone}. I live at ${PII.street}, Leeds. Profile: https://www.${PII.link}`,
        skills: ['Python', 'SQL', `mail ${PII.email}`],
        experience: [{ title: 'Senior Data Engineer', company: 'Northwind Analytics', startDate: '2020-02', endDate: '2024-06', description: `Built ETL. Reference: ${PII.name}, ${PII.phone2}, ${PII.gh}, mobile ${PII.mobile}` }],
        education: [{ school: 'University of Leeds', degree: `BSc (contact ${PII.email})`, year: '2016' }],
      },
    });
    expect(created.status).toBe(201);
    resumeId = created.body.id;
    await settle();
    const embeds = sentIn('manual-resume').filter((c) => c.url.startsWith('/embed'));
    expect(embeds.length).toBeGreaterThan(0);
    expect(leaks(embeds, [...CONTACT, PII.name])).toEqual([]);
    // what is kept is the signal: skills, employer, title
    expect(text(embeds)).toContain('Northwind Analytics');
    expect(text(embeds)).toContain('Python');
    // the stored chunks are the same masked text
    const chunks = await harness.mongoose.connection.collection('embeddings').find({}).toArray().catch(() => []);
    for (const chunk of chunks) for (const secret of [...CONTACT, PII.name]) expect(JSON.stringify(chunk.text ?? chunk.chunkText ?? ''), secret).not.toContain(secret);

    phase = 'review';
    expect((await seeker.request('POST', `/resumes/${resumeId}/review`)).status).toBe(200);
    expect(leaks(sentIn('review'))).toEqual([]);
  });

  it('matching, scoring, summaries, search and the coach send no contact detail and no name', async () => {
    phase = 'job-post';
    const job = await recruiter.request('POST', '/jobs', { body: { title: 'Data Engineer', description: 'Build Python and SQL pipelines for retail analytics.', requiredSkills: ['Python', 'SQL'], status: 'open' } });
    expect(job.status).toBe(201);
    jobId = job.body.id;
    await settle();
    phase = 'ats-score';
    await seeker.request('POST', `/resumes/${resumeId}/ats-score`, { body: { jobId } });
    await settle();
    phase = 'apply-and-match';
    await seeker.request('POST', `/jobs/${jobId}/apply`, { body: {} });
    await settle();
    await recruiter.request('POST', `/jobs/${jobId}/match`);
    await settle();
    await settleRankingOf(jobId);
    phase = 'seeker-matches';
    expect((await seeker.request('GET', '/jobs/matches')).status).toBe(200);
    phase = 'candidate-search';
    expect((await recruiter.request('GET', `/candidates/search?q=${encodeURIComponent('python engineer leeds')}&jobId=${jobId}`)).status).toBe(200);
    phase = 'coach';
    const session = await seeker.request('POST', '/coaching/sessions');
    const turn = await seeker.request('POST', `/coaching/sessions/${session.body.id}/messages`, { body: { message: 'How do I move into machine learning?' } });
    expect(turn.status).toBe(200);
    phase = 'coach-turn2';
    expect((await seeker.request('POST', `/coaching/sessions/${session.body.id}/messages`, { body: { message: 'And what about my earlier experience?' } })).status).toBe(200);
    await settle();
    for (const name of ['ats-score', 'seeker-matches', 'candidate-search', 'coach', 'coach-turn2']) {
      expect(leaks(sentIn(name), [...CONTACT, PII.name]), name).toEqual([]);
    }
    // The recruiter's match explanation names the candidate (docs/PRIVACY_FLOWS.md says so): the name leaves in THAT call and in no other
    // call of the matching step, and no contact detail leaves at all.
    const matching = sentIn('apply-and-match');
    expect(leaks(matching)).toEqual([]);
    const withName = matching.filter((c) => JSON.stringify(c.body).includes(PII.name));
    expect(withName.length).toBeGreaterThan(0);
    for (const call of withName) expect(call.url).toContain('chat');
    for (const call of withName) expect(JSON.stringify(call.body)).toContain('Match score:');
    expect(sentIn('coach').length + sentIn('coach-turn2').length).toBeGreaterThan(0);
  });

  it('skill gap, learning plan and interview generation send no contact detail', async () => {
    phase = 'skill-gap';
    expect((await seeker.request('GET', '/coaching/skill-gap?targetRole=Senior%20Data%20Engineer')).status).toBe(200);
    phase = 'learning-plan';
    expect((await seeker.request('POST', '/learning/plans', { body: {} })).status).toBe(200);
    phase = 'interview-generate';
    expect((await seeker.request('POST', '/interviews/generate', { body: { targetRole: 'Data Engineer', interviewType: 'technical' } })).status).toBe(200);
    await settle();
    for (const name of ['skill-gap', 'learning-plan', 'interview-generate']) {
      expect(sentIn(name).length, `${name} made a provider call`).toBeGreaterThan(0);
      expect(leaks(sentIn(name), [...CONTACT, PII.name]), name).toEqual([]);
    }
  });
});
