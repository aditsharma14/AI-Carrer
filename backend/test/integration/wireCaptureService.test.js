import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';

const require = createRequire(import.meta.url);

// Audit round 2, item 5 (the Python AI service path): wireCapture.test.js proves what the JavaScript path sends. This file does the same
// for the path where the work is done by the Python service (AI_SERVICE_LLM, _PARSE, _COACH, _AGENT, _RETRIEVAL on), from both ends of it:
//   node -> service   a recording proxy between Node and the REAL service process (the HMAC signature passes through untouched)
//   service -> model  the fake "Groq" the service was started with (GROQ_BASE_URL), which also tells apart the service's key from Node's
// The service calls back into Node for tenant data (AI_NODE_CALLBACK_URL), so the real app also listens on the call-back port.
// It means something only in the pass where the service is up (AI_SERVICE_EXPECT=service, as in llmService.test.js); in the other two
// passes the JavaScript path is the one running, wireCapture.test.js covers it, and this file checks that the pass is configured as it says.
// With WIRE_CAPTURE_SERVICE_OUT set, the capture is saved.
const { PII, CONTACT, sleep, UPLOADED, modelReply, docx } = require('./support/wireFixtures');
const expected = process.env.AI_SERVICE_EXPECT || 'off';
const GROQ_PORT = Number(process.env.FAKE_GROQ_PORT || 5998);
const CALLBACK_PORT = Number(process.env.AGENT_CALLBACK_PORT || 5997);
const SERVICE_KEY = 'service-side-groq-key';
const realServiceUrl = process.env.AI_SERVICE_URL || '';

const toService = []; // Node -> service
const toModel = []; // service -> model, and Node -> model (its own key), told apart by `auth`
let phase = 'boot';
let proxy;
let groq;
let callback;

// This file overrides process.env (and sets AI_SERVICE_URL to its own proxy and GROQ_BASE_URL to its fake model). Under a pool where
// several files share one worker process (vmForks) those would leak into later files, so every key it touches is saved here and put
// back in afterAll, unset keys included.
const OVERRIDDEN = ['AI_PROVIDER', 'GROQ_API_KEY', 'GROQ_BASE_URL', 'AI_SERVICE_URL', 'RATE_LIMIT_AI_MAX', 'RATE_LIMIT_GENERAL_MAX'];
const savedEnv = Object.fromEntries(OVERRIDDEN.map((k) => [k, process.env[k]]));
const restoreEnv = () => {
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};

// The app reads these when it is first required, which is inside startHarness below.
process.env.AI_PROVIDER = 'groq';
process.env.GROQ_API_KEY = 'node-side-groq-key';
process.env.RATE_LIMIT_AI_MAX = '100000';
process.env.RATE_LIMIT_GENERAL_MAX = '100000';

const listen = (server, port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
const readBody = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
const parsed = (buffer) => {
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    return buffer.toString('utf8');
  }
};

describe('what the AI calls send on the wire when the Python AI service does the work', () => {
  let harness;
  let workers;
  let seeker;
  let recruiter;

  beforeAll(async () => {
    if (expected === 'service') {
      // Node talks to the proxy; the proxy forwards the bytes unchanged to the real service.
      const target = new URL(realServiceUrl);
      proxy = http.createServer(async (req, res) => {
        const body = await readBody(req);
        toService.push({ phase, method: req.method, url: req.url, body: parsed(body) });
        const upstream = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers }, (back) => {
          res.writeHead(back.statusCode, back.headers);
          back.pipe(res);
        });
        upstream.on('error', () => res.writeHead(502).end());
        upstream.end(body);
      });
      await listen(proxy, 0);
      process.env.AI_SERVICE_URL = `http://127.0.0.1:${proxy.address().port}`;
      groq = http.createServer(async (req, res) => {
        const body = parsed(await readBody(req));
        toModel.push({ phase, auth: req.headers.authorization, url: req.url, body });
        res.setHeader('content-type', 'application/json');
        let content;
        try {
          content = modelReply(body.messages ?? []);
        } catch {
          content = JSON.stringify({ reply: 'ok' });
        }
        res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
      });
      await listen(groq, GROQ_PORT);
      process.env.GROQ_BASE_URL = `http://127.0.0.1:${GROQ_PORT}/v1`; // Node's own calls (a fallback) land in the same recorder, with Node's key
    }
    const { startHarness } = require('./support/harness');
    const { createUserWithOrg } = require('./support/factories');
    const { login } = require('./support/session');
    harness = await startHarness();
    await harness.reset();
    if (expected === 'service') {
      callback = require('../../src/app').listen(CALLBACK_PORT, '127.0.0.1');
      await new Promise((resolve) => callback.once('listening', resolve));
    }
    const { startAiWorkers } = require('../../src/queue/workers/aiWorker');
    workers = startAiWorkers();
    seeker = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'seeker', name: PII.name, email: PII.email }));
    recruiter = await login(harness, await createUserWithOrg(harness.mongoose, { role: 'org_admin', name: 'Hiring Lead' }));
  }, 120000);

  afterAll(async () => {
    if (process.env.WIRE_CAPTURE_SERVICE_OUT) {
      // the per-run call-back token (signed with the CI secret) is not kept in the saved capture
      const saved = toService.map((c) => (c.body && typeof c.body === 'object' && 'callbackToken' in c.body ? { ...c, body: { ...c.body, callbackToken: '[redacted run token]' } } : c));
      fs.writeFileSync(process.env.WIRE_CAPTURE_SERVICE_OUT, `${JSON.stringify({ expected, toService: saved, toModel }, null, 1)}\n`);
    }
    try {
      await Promise.all((workers || []).map((w) => w.close(true).catch(() => {})));
      for (const server of [callback, groq, proxy]) if (server) await new Promise((resolve) => server.close(resolve));
      await harness.stop();
    } finally {
      restoreEnv();
    }
  });

  const settle = async (ms = 40000) => {
    const jobs = harness.mongoose.connection.collection('aijobs');
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if ((await jobs.countDocuments({ status: { $in: ['queued', 'processing'] } })) === 0) return;
      await sleep(250);
    }
    throw new Error('AI jobs did not settle');
  };
  const inPhase = (list, names) => list.filter((c) => [].concat(names).includes(c.phase));
  const text = (calls) => JSON.stringify(calls.map((c) => c.body));
  const leaks = (calls, secrets = CONTACT) => secrets.filter((s) => text(calls).includes(s));

  it('is configured the way this CI pass says it is', () => {
    const { flags } = require('../../src/config/env').aiService;
    const on = expected !== 'off';
    expect({ llm: flags.llm, parse: flags.parse, coach: flags.coach, agent: flags.agent, retrieval: flags.retrieval }).toEqual({ llm: on, parse: on, coach: on, agent: on, retrieval: on });
  });

  it('an uploaded resume: the service gets the text, and what it sends to the model has no contact detail', async () => {
    if (expected !== 'service') return; // this pass runs the JavaScript path: wireCapture.test.js
    phase = 'upload-parse';
    const form = new FormData();
    form.append('resume', new Blob([await docx(UPLOADED)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'cv.docx');
    const res = await fetch(`${harness.baseUrl}/resumes/upload`, { method: 'POST', headers: { authorization: `Bearer ${seeker.token}`, 'x-org-id': String(seeker.orgId) }, body: form });
    expect(res.status).toBe(202);
    await settle();
    const sent = inPhase(toService, 'upload-parse');
    expect(sent.length, 'Node called the service').toBeGreaterThan(0);
    const model = inPhase(toModel, 'upload-parse').filter((c) => c.auth === `Bearer ${SERVICE_KEY}`);
    expect(model.length, 'the service called the model with its own key').toBeGreaterThan(0);
    expect(leaks(model)).toEqual([]);
    expect(text(model)).toContain('[ADDRESS]');
    expect(text(model)).toContain(PII.name); // by design: the parser needs the name and the years (PRIVACY_FLOWS.md)
  });

  let resumeId;
  let jobId;
  it('review, ATS score, matching, search, the coach, skill gap, learning plan and interview: the model sees no contact detail and no name', async () => {
    if (expected !== 'service') return;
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
    phase = 'review';
    expect((await seeker.request('POST', `/resumes/${resumeId}/review`)).status).toBe(200);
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
    phase = 'seeker-matches';
    expect((await seeker.request('GET', '/jobs/matches')).status).toBe(200);
    phase = 'candidate-search';
    expect((await recruiter.request('GET', `/candidates/search?q=${encodeURIComponent('python engineer leeds')}&jobId=${jobId}`)).status).toBe(200);
    phase = 'coach';
    const session = await seeker.request('POST', '/coaching/sessions');
    expect((await seeker.request('POST', `/coaching/sessions/${session.body.id}/messages`, { body: { message: 'How do I move into machine learning?' } })).status).toBe(200);
    phase = 'skill-gap';
    expect((await seeker.request('GET', '/coaching/skill-gap?targetRole=Senior%20Data%20Engineer')).status).toBe(200);
    phase = 'learning-plan';
    expect((await seeker.request('POST', '/learning/plans', { body: {} })).status).toBe(200);
    phase = 'interview-generate';
    expect((await seeker.request('POST', '/interviews/generate', { body: { targetRole: 'Data Engineer', interviewType: 'technical' } })).status).toBe(200);
    await settle();

    const every = ['review', 'ats-score', 'seeker-matches', 'candidate-search', 'coach', 'skill-gap', 'learning-plan', 'interview-generate'];
    // The review sends the resume as written, so a name written into the summary goes with it (the same on the JavaScript path;
    // PRIVACY_FLOWS.md lists only contact details as removed for the review). Every other call must carry neither.
    for (const name of every) expect(leaks(inPhase(toModel, name), name === 'review' ? CONTACT : [...CONTACT, PII.name]), `${name}: what reaches the model`).toEqual([]);
    // the recruiter's match explanation names the candidate, as in the JavaScript path (PRIVACY_FLOWS.md); no contact detail goes with it
    expect(leaks(inPhase(toModel, 'apply-and-match'))).toEqual([]);
    // And the leg before it, Node -> service: nothing but the name (the parse and the review need it) leaves Node with a contact detail
    // in it, so the service never holds more than a third-party model would be sent. Audit round 2: the skills list went unmasked.
    for (const name of [...every, 'upload-parse', 'apply-and-match']) expect(leaks(inPhase(toService, name)), `${name}: what Node sends the service`).toEqual([]);
    // the service really did the work: it called the model with its own key in at least these steps
    const servedByService = every.filter((name) => inPhase(toModel, name).some((c) => c.auth === `Bearer ${SERVICE_KEY}`));
    expect(servedByService).toEqual(expect.arrayContaining(['review', 'coach', 'skill-gap', 'learning-plan', 'interview-generate']));
  });
});
