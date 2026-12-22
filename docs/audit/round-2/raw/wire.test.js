// Round 2: what each AI call really sends. A real HTTP fake of the provider records the request bodies on the wire.
// Real API, real workers, real MongoDB/Redis; only the provider URL points at this fake. Synthetic PII only.
import { describe, it, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
const B = 'C:/MyCode/AI-Carrer/backend/';
const require = createRequire(B + 'x.js');
const PORT = 5980;
process.env.AI_PROVIDER = 'groq'; process.env.GROQ_API_KEY = 'fake-not-a-key'; process.env.GROQ_BASE_URL = `http://127.0.0.1:${PORT}/v1`;
process.env.EMBEDDING_PROVIDER = 'huggingface'; process.env.HF_TOKEN = 'fake-not-a-token'; process.env.HF_EMBEDDING_URL = `http://127.0.0.1:${PORT}/embed`;
process.env.RATE_LIMIT_AI_MAX = '100000'; process.env.RATE_LIMIT_GENERAL_MAX = '100000';
const OUT = 'C:/MyCode/AI-Carrer/docs/audit/round-2/raw/wire-capture.json';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PII = { name: 'Priya Natarajan', email: 'priya.natarajan@example.org', phone: '+44 7700 900123', phone2: '(212) 555-0187', street: '17 Elm Grove Road', city: 'Leeds', post: 'LS6 2AB', link: 'https://www.linkedin.com/in/priya-natarajan-synth', gh: 'github.com/priyanat', dob: '14 March 1994', grad: '2016', employer: 'Northwind Analytics', school: 'University of Leeds' };
const TEXT = [PII.name, `Email: ${PII.email} | Mobile: ${PII.phone} | Alt: ${PII.phone2}`, `${PII.street}, ${PII.city} ${PII.post}`, `${PII.link} | ${PII.gh}`, `Date of birth: ${PII.dob}`, 'Summary: data engineer who builds Python and SQL pipelines.', `Experience: ${PII.employer}, 2017 to 2022, built ETL in Python and Airflow.`, `Education: BSc Computer Science, ${PII.school}, graduated ${PII.grad}`, 'Skills: Python, SQL, Airflow, Docker'].join('\n');

describe('wire capture', { timeout: 600000 }, () => {
  let h, server, workers, phase = 'boot'; const captured = [];
  beforeAll(async () => {
    server = http.createServer((req, res) => {
      let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
        let body; try { body = JSON.parse(b); } catch { body = b; }
        captured.push({ phase, url: req.url, body });
        res.setHeader('content-type', 'application/json');
        if (req.url.startsWith('/embed')) { const n = Array.isArray(body?.inputs) ? body.inputs.length : 1; return res.end(JSON.stringify(Array.from({ length: n }, () => Array.from({ length: 384 }, (_, i) => Math.sin(i))))); }
        res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 'ok', skills: ['python'], experience: [], education: [], name: 'x', explanation: 'ok', questions: [], reply: 'ok' }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }));
      });
    });
    await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
    const { startHarness } = require(B + 'test/integration/support/harness');
    h = await startHarness();
    const { startAiWorkers } = require(B + 'src/queue/workers/aiWorker');
    workers = startAiWorkers();
  });
  afterAll(async () => {
    fs.writeFileSync(OUT, JSON.stringify(captured, null, 1));
    await Promise.all((workers || []).map((w) => w.close(true).catch(() => {})));
    server.close(); await h.stop();
  });

  it('runs each feature and records the wire', async () => {
    const { createUserWithOrg } = require(B + 'test/integration/support/factories');
    const { tokenFor } = require(B + 'test/integration/support/session');
    const jobsRepo = require(B + 'src/modules/aiJobs/aiJob.repository');
    await h.reset();
    const seeker = await createUserWithOrg(h.mongoose, { role: 'seeker', name: PII.name, email: PII.email });
    const admin = await createUserWithOrg(h.mongoose, { role: 'org_admin' });
    const ts = await tokenFor(h, seeker.user.id), ta = await tokenFor(h, admin.user.id);
    const S = (m, p, o = {}) => h.request(m, p, { token: ts, orgId: seeker.organization.id, ...o });
    const A = (m, p, o = {}) => h.request(m, p, { token: ta, orgId: admin.organization.id, ...o });
    const log = {};
    const waitJobs = async (ms = 20000) => { const end = Date.now() + ms; while (Date.now() < end) { const n = await h.mongoose.connection.collection('aijobs').countDocuments({ status: { $in: ['queued', 'processing'] } }); if (!n) return; await sleep(500); } };

    // 1 upload a DOCX (resume parsing)
    phase = 'upload-parse';
    const JSZip = require('jszip'); const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    const paras = TEXT.split('\n').map((l) => `<w:p><w:r><w:t xml:space="preserve">${l.replace(/&/g, '&amp;')}</w:t></w:r></w:p>`).join('');
    zip.file('word/document.xml', `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}</w:body></w:document>`);
    const buf = await zip.generateAsync({ type: 'nodebuffer' });
    const form = new FormData(); form.append('resume', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), 'cv.docx');
    const up = await fetch(`http://127.0.0.1:${h.baseUrl ? new URL(h.baseUrl).port : ''}/api/v1/resumes/upload`, { method: 'POST', headers: { authorization: `Bearer ${ts}`, 'x-org-id': String(seeker.organization.id) }, body: form }).catch((e) => ({ status: 'ERR ' + e.message, text: async () => '' }));
    log.upload = { status: up.status, body: (await up.text()).slice(0, 300) };
    await waitJobs(40000);
    log.fileRowsAfterParse = await h.mongoose.connection.collection('uploadedfiles').countDocuments({});

    // 2 a manual resume carrying the same PII in its fields (review, ats, matching, embedding)
    phase = 'manual-resume';
    const mr = await S('POST', '/resumes', { body: { title: `${PII.name} resume`, summary: `${TEXT}`.slice(0, 1500), skills: ['Python', 'SQL'], experience: [{ company: PII.employer, title: 'Data Engineer', startDate: '2017-01', endDate: '2022-01', description: `Reach me at ${PII.email} or ${PII.phone}` }], education: [{ school: PII.school, degree: 'BSc', endDate: PII.grad }] } });
    log.manual = { status: mr.status, id: mr.body?.id || mr.body?._id };
    await waitJobs(30000);
    const resumeId = mr.body?.id || mr.body?._id || mr.body?.resume?.id;

    phase = 'review';
    log.review = (await S('POST', `/resumes/${resumeId}/review`)).status; await waitJobs(20000);

    // 3 recruiter side: job, application, matching, ranking, candidate summary
    phase = 'job-post';
    const jb = await A('POST', '/jobs', { body: { title: 'Data Engineer', description: 'Build Python and SQL pipelines. Contact hiring@example.org', requiredSkills: ['Python', 'SQL'], status: 'open' } });
    log.job = { status: jb.status, body: JSON.stringify(jb.body).slice(0, 200) };
    const jobId = jb.body?.id || jb.body?._id || jb.body?.job?.id; await waitJobs(20000);
    phase = 'ats-score';
    log.ats = (await S('POST', `/resumes/${resumeId}/ats-score`, { body: { jobId } })).status; await waitJobs(20000);
    phase = 'apply-and-match';
    log.apply = (await S('POST', `/jobs/${jobId}/apply`)).status; await waitJobs(20000);
    log.match = (await A('POST', `/jobs/${jobId}/match`)).status; await waitJobs(30000);
    const cands = await A('GET', `/jobs/${jobId}/candidates`); log.cands = { status: cands.status, body: JSON.stringify(cands.body).slice(0, 300) };
    const candId = cands.body?.candidates?.[0]?.candidateId || cands.body?.candidates?.[0]?.id || cands.body?.[0]?.candidateId;
    phase = 'candidate-summary';
    if (candId) log.summary = (await A('POST', `/jobs/${jobId}/candidates/${candId}/summary`)).status;
    phase = 'candidate-search';
    log.search = (await A('GET', `/candidates/search?q=${encodeURIComponent('python engineer leeds')}&jobId=${jobId}`)).status;

    // 4 seeker side: skill gap, learning, interview, coach
    phase = 'skill-gap';
    log.gap = (await S('GET', '/coaching/skill-gap?targetRole=Senior%20Data%20Engineer')).status;
    phase = 'learning';
    log.learn = (await S('GET', '/learning/recommendations')).status; log.plan = (await S('POST', '/learning/plans', { body: {} })).status;
    phase = 'interview-generate';
    log.interview = (await S('POST', '/interviews/generate', { body: { targetRole: 'Data Engineer', interviewType: 'technical', jobId } })).status; await waitJobs(20000);
    phase = 'coach';
    const sess = await S('POST', '/coaching/sessions'); const sid = sess.body?.id || sess.body?._id || sess.body?.session?.id;
    log.coach = (await S('POST', `/coaching/sessions/${sid}/messages`, { body: { message: `Hi, I am ${PII.name}, how do I move into ML? My number is ${PII.phone}.` } })).status;
    phase = 'coach-turn2';
    log.coach2 = (await S('POST', `/coaching/sessions/${sid}/messages`, { body: { message: 'And what about my earlier experience?' } })).status;
    await waitJobs(10000);
    fs.writeFileSync(OUT.replace('capture', 'flow-log'), JSON.stringify(log, null, 1));
  });
});
