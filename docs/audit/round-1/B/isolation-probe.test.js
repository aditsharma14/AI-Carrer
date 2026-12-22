import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
// ROUND 1 AUDIT (item C) - auditor's probe, NOT part of the product's suite. Prints findings; asserts nothing so every observation is shown.
describe('audit C', () => {
  let h; const out = [];
  const log = (...a) => out.push(a.join(' '));
  afterAll(async () => { require('node:fs').writeFileSync('../docs/audit/round-1/C-isolation-probe-out.txt', '$ npm run test:integration -- --pool=vmForks test/integration/zzAuditIsolation.test.js\n' + out.join('\n') + '\n'); await h.stop(); });
  it('probe', async () => {
    h = await startHarness(); await h.reset(); const m = h.mongoose; const PW = 'correct-horse-battery';
    const A = await createUserWithOrg(m, { password: PW, name: 'A Admin' });
    const B = await createUserWithOrg(m, { password: PW, name: 'B Admin' });
    const S = await createUserWithOrg(m, { role: 'seeker', password: PW, name: 'Seeker S SECRET-SEEKER-NAME' }); // seeker in own personal org, never applied anywhere
    const S2 = await createUserWithOrg(m, { role: 'seeker', password: PW, name: 'Seeker applied' });
    const login = async (u) => (await h.request('POST', '/auth/login', { body: { email: u.email, password: PW } })).body.accessToken;
    const [tA, tB, tS, tS2] = [await login(A.user), await login(B.user), await login(S.user), await login(S2.user)];
    // seeker S has a parsed resume with PII
    const ver = await insertRaw(m, 'ResumeVersion', { orgId: S.organization.id, resumeId: null, rawText: 'SECRET-RAW alice@private.test +1 555 0100', structuredData: { summary: 'SECRET-SUMMARY', skills: ['go'], experience: [], education: [] }, security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] } });
    const resume = await insertRaw(m, 'Resume', { orgId: S.organization.id, userId: S.user.id, title: 'SECRET-TITLE', source: 'manual', status: 'parsed', currentVersionId: ver._id });
    await m.model('ResumeVersion').collection.updateOne({ _id: ver._id }, { $set: { resumeId: resume._id } });
    const job = await insertRaw(m, 'Job', { orgId: A.organization.id, createdBy: A.user.id, title: 'Open job', location: 'Remote', employmentType: 'full_time', description: 'd', requirements: { skills: ['go'] }, status: 'open', applicantCount: 0 });
    const R = (method, path, token, o = {}) => h.request(method, path, { token, ...o });
    // 1. x-org-id spoof
    for (const p of ['/jobs', '/organizations/members', '/audit-log', '/analytics/overview']) log('1 A-token naming org B:', p, (await R('GET', p, tA, { orgId: B.organization.id })).status);
    // 2. role crossings inside own org (seeker S on recruiter/admin routes)
    for (const [mt, p] of [['GET', '/candidates/search?q=go'], ['GET', '/analytics/overview'], ['GET', '/audit-log'], ['GET', '/organizations/members'], ['POST', '/organizations/invites'], ['POST', '/jobs'], ['GET', `/jobs/${job._id}/candidates`], ['GET', '/jobs']]) {
      const r = await R(mt, p, tS, mt === 'POST' ? { body: {} } : {}); log('2 seeker:', mt, p, r.status);
    }
    // 3. what does a seeker (org S) see of org A's open job?
    const jm = await R('GET', '/jobs/matches', tS); log('3 GET /jobs/matches', jm.status, JSON.stringify(jm.body).slice(0, 700));
    const jj = await R('GET', `/jobs/${job._id}`, tS); log('3 seeker GET /jobs/:id of other org (draft or open)', jj.status, JSON.stringify(jj.body).slice(0, 300));
    // 4. recruiter A looks at a seeker who never applied
    const cs = await R('GET', '/candidates/search?q=go', tA); log('4 A search candidates', cs.status, JSON.stringify(cs.body).slice(0, 400));
    const cd = await R('GET', `/candidates/${S.user.id}?jobId=${job._id}`, tA); log('4 A GET /candidates/<non-applicant seeker>', cd.status, JSON.stringify(cd.body).slice(0, 400));
    const cd2 = await R('GET', `/candidates/${S.user.id}?jobId=${job._id}`, tB, { }); log('4 B GET same', cd2.status);
    const sum = await R('POST', `/jobs/${job._id}/candidates/${S.user.id}/summary`, tA, { body: {} }); log('4 A summary for non-applicant', sum.status, JSON.stringify(sum.body).slice(0, 300));
    // 5. seeker applies, then what does A see
    const ap = await R('POST', `/jobs/${job._id}/apply`, tS2, { body: { resumeId: String(resume._id) } }); log('5 S2 applies with S\'s resume id (another user\'s resume)', ap.status, JSON.stringify(ap.body).slice(0, 300));
    const ap2 = await R('POST', `/jobs/${job._id}/apply`, tS, { body: { resumeId: String(resume._id) } }); log('5 S applies with own resume', ap2.status, JSON.stringify(ap2.body).slice(0, 300));
    const cl = await R('GET', `/jobs/${job._id}/candidates`, tA); log('5 A candidate list', cl.status, JSON.stringify(cl.body).slice(0, 600));
    const cdet = await R('GET', `/candidates/${S.user.id}?jobId=${job._id}`, tA); log('5 A candidate detail after apply', cdet.status, JSON.stringify(cdet.body).slice(0, 600));
    // 6. B: same detail, same job
    log('6 B GET job candidates', (await R('GET', `/jobs/${job._id}/candidates`, tB)).status, 'B GET candidate', (await R('GET', `/candidates/${S.user.id}?jobId=${job._id}`, tB)).status);
    // 7. candidate S withdraws? deletes account -> A still sees?
  }, 60000);
});
