import { describe, it, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const B = 'C:/MyCode/AI-Carrer/backend/';
const require = createRequire(B + 'x.js');
process.env.RATE_LIMIT_AI_MAX = '100000'; process.env.RATE_LIMIT_GENERAL_MAX = '100000';
const { startHarness } = require(B + 'test/integration/support/harness');
const { createUserWithOrg } = require(B + 'test/integration/support/factories');
const { tokenFor } = require(B + 'test/integration/support/session');
describe('tenant attack', { timeout: 300000 }, () => {
  let h; beforeAll(async () => { h = await startHarness(); }); afterAll(async () => { await h.stop(); });
  it('org B reaches for org A', async () => {
    await h.reset();
    const A1 = await createUserWithOrg(h.mongoose, { role: 'org_admin' }), A2 = await createUserWithOrg(h.mongoose, { role: 'seeker' });
    const B1 = await createUserWithOrg(h.mongoose, { role: 'org_admin' }), B2 = await createUserWithOrg(h.mongoose, { role: 'seeker' });
    const tok = async (u) => ({ t: await tokenFor(h, u.user.id), o: u.organization.id });
    const a1 = await tok(A1), a2 = await tok(A2), b1 = await tok(B1), b2 = await tok(B2);
    const call = (who, m, p, body, extra = {}) => h.request(m, p, { token: who.t, orgId: who.o, body, ...extra });
    const out = []; const rec = (label, r, expectCodes) => { const ok = expectCodes.includes(r.status); out.push({ label, status: r.status, ok, leak: ok ? undefined : (r.text || '').slice(0, 160) }); };
    // org A data
    const out0 = 0; const resume = (await call(a2, 'POST', '/resumes', { title: 'SECRET-A', summary: 'a-secret-summary', skills: ['js'], experience: [], education: [] })).body;
    const jr = await call(a1, 'POST', '/jobs', { title: 'A-ONLY-JOB', description: 'secret job of A: build python and sql pipelines for the A team', requiredSkills: ['js'], status: 'open' }); const job = jr.body; out.push({ jobCreate: jr.status, text: (jr.text||'').slice(0,200) });
    const sess = (await call(a2, 'POST', '/coaching/sessions')).body;
    await call(a2, 'POST', `/coaching/sessions/${sess.id}/messages`, { message: 'a-private-coach-message' });
    const ats = await call(a2, 'POST', `/resumes/${resume.id}/ats-score`, { jobId: job.id });
    const aiJobId = ats.body?.jobId;
    const iv = await call(a2, 'POST', '/interviews/generate', { targetRole: 'Secret Role A', type: 'behavioral' }); const ivJob = iv.body?.jobId;
    const secretIds = { resume: resume.id, job: job.id, sess: sess.id, aiJobId, ivJob };
    out.push({ setup: secretIds });
    const NF = [403, 404], B_ = [403, 404, 400];
    for (const [who, label] of [[b2, 'B seeker'], [b1, 'B admin']]) {
      rec(`${label} GET resume`, await call(who, 'GET', `/resumes/${resume.id}`), NF);
      rec(`${label} PATCH resume`, await call(who, 'PATCH', `/resumes/${resume.id}`, { title: 'pwned' }), NF);
      rec(`${label} DELETE resume`, await call(who, 'DELETE', `/resumes/${resume.id}`), NF);
      rec(`${label} review resume`, await call(who, 'POST', `/resumes/${resume.id}/review`), NF);
      rec(`${label} ats-score A resume`, await call(who, 'POST', `/resumes/${resume.id}/ats-score`, { jobId: job.id }), NF);
      rec(`${label} GET job`, await call(who, 'GET', `/jobs/${job.id}`), NF);
      rec(`${label} PATCH job`, await call(who, 'PATCH', `/jobs/${job.id}`, { title: 'pwned' }), NF);
      rec(`${label} apply to A job`, await call(who, 'POST', `/jobs/${job.id}/apply`), NF);
      rec(`${label} match A job`, await call(who, 'POST', `/jobs/${job.id}/match`), NF.concat([403]));
      rec(`${label} candidates of A job`, await call(who, 'GET', `/jobs/${job.id}/candidates`), NF);
      rec(`${label} message A session`, await call(who, 'POST', `/coaching/sessions/${sess.id}/messages`, { message: 'hi' }), NF);
      if (aiJobId) rec(`${label} GET ai-job of A`, await call(who, 'GET', `/ai-jobs/${aiJobId}`), NF);
      if (ivJob) rec(`${label} GET ai-job (interview) of A`, await call(who, 'GET', `/ai-jobs/${ivJob}`), NF);
      // header spoof: B's token naming A's org
      rec(`${label} spoof x-org-id=A GET resume`, await h.request('GET', `/resumes/${resume.id}`, { token: who.t, orgId: A2.organization.id }), NF);
      rec(`${label} spoof x-org-id=A list resumes`, await h.request('GET', '/resumes', { token: who.t, orgId: A2.organization.id }), NF);
      rec(`${label} spoof x-org-id=A GET jobs`, await h.request('GET', '/jobs', { token: who.t, orgId: A1.organization.id }), NF);
      rec(`${label} spoof x-org-id=A members`, await h.request('GET', '/organizations/members', { token: who.t, orgId: A1.organization.id }), NF);
      rec(`${label} spoof x-org-id=A audit-log`, await h.request('GET', '/audit-log', { token: who.t, orgId: A1.organization.id }), NF);
      rec(`${label} spoof invites into A`, await h.request('POST', '/organizations/invites', { token: who.t, orgId: A1.organization.id, body: { email: 'x@example.test', role: 'org_admin' } }), NF);
    }
    // own lists must not contain A's data
    for (const [who, label] of [[b2, 'B seeker'], [b1, 'B admin']]) for (const p of ['/resumes', '/jobs', '/coaching/sessions', '/jobs/matches', '/audit-log', '/analytics/overview', '/candidates/search?q=SECRET', '/organizations/members', '/interviews/mock-sessions', '/feedback']) {
      const r = await call(who, 'GET', p); const blob = r.text || '';
      const leaked = /SECRET-A|A-ONLY-JOB|a-secret-summary|a-private-coach|Secret Role A|secret job of A/i.test(blob) || blob.includes(String(A1.organization.id)) || blob.includes(String(A2.user.id)) || blob.includes(String(A1.user.id));
      out.push({ label: `${label} list ${p}`, status: r.status, ok: !leaked, leak: leaked ? blob.slice(0, 200) : undefined });
    }
    // sanity: A can still see its own data (not trivially passing)
    out.push({ label: 'A sanity GET resume', status: (await call(a2, 'GET', `/resumes/${resume.id}`)).status });
    out.push({ label: 'A sanity GET job', status: (await call(a1, 'GET', `/jobs/${job.id}`)).status });
    // verify A's data unchanged
    out.push({ label: 'A data after attack', resume: await h.mongoose.connection.collection('resumes').findOne({ _id: new h.mongoose.Types.ObjectId(resume.id) }, { projection: { title: 1, deletedAt: 1 } }), job: (await h.mongoose.connection.collection('jobs').findOne({ _id: new h.mongoose.Types.ObjectId(job.id) }, { projection: { title: 1 } })) });
    fs.writeFileSync('C:/MyCode/AI-Carrer/docs/audit/round-2/raw/tenant-results.json', JSON.stringify(out, null, 1));
  });
});
