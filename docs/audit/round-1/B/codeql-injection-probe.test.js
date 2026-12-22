import { describe, it, afterAll } from 'vitest';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
// ROUND 1 AUDIT (CodeQL triage): can an operator object reach a Mongo filter through a route with no validate()?
describe('audit CodeQL triage', () => {
  let h; const out = []; const log = (...a) => out.push(a.join(' '));
  afterAll(async () => { require('node:fs').writeFileSync('../docs/audit/round-1/C-codeql-injection-probe-out.txt', '$ npm run test:integration -- --pool=vmForks test/integration/zzAuditInject.test.js\n' + out.join('\n') + '\n'); await h.stop(); });
  it('probe', async () => {
    h = await startHarness(); await h.reset(); const m = h.mongoose; const PW = 'correct-horse-battery';
    const U1 = await createUserWithOrg(m, { role: 'org_admin', password: PW });
    const login = async (u) => (await h.request('POST', '/auth/login', { body: { email: u.email, password: PW } })).body.accessToken;
    const t1 = await login(U1.user);
    const R = (mt, p, o = {}) => h.request(mt, p, { token: t1, ...o });
    const mk = (userId, ago) => insertRaw(m, 'SkillGapReport', { orgId: U1.organization.id, userId, targetRole: 'Backend Engineer', gaps: [{ skill: 'go', severity: 'high' }], createdAt: new Date(Date.now() - ago), updatedAt: new Date(Date.now() - ago) });
    const other = new m.Types.ObjectId();
    const rOther = await mk(other, 10_000); // another user's report in the SAME org, older
    const rMine = await mk(U1.user.id, 1_000);
    const res = async (label, r) => log(label, '->', r.status, JSON.stringify(r.body).slice(0, 160));
    await res('POST /learning/plans {skillGapReportId: <own id string>}', await R('POST', '/learning/plans', { body: { skillGapReportId: String(rMine._id) } }));
    await res('POST /learning/plans {skillGapReportId: {"$ne": null}}  (operator object)', await R('POST', '/learning/plans', { body: { skillGapReportId: { $ne: null } } }));
    await res('POST /learning/plans {skillGapReportId: {"$gt": "000000000000000000000000"}} (matches either report)', await R('POST', '/learning/plans', { body: { skillGapReportId: { $gt: '000000000000000000000000' } } }));
    await res('POST /learning/plans {skillGapReportId: {"$in":[own id]}} (oracle on own)', await R('POST', '/learning/plans', { body: { skillGapReportId: { $in: [String(rMine._id)] } } }));
    await res('POST /learning/plans {skillGapReportId: {"$in":[other user\'s id]}} (oracle on other user)', await R('POST', '/learning/plans', { body: { skillGapReportId: { $in: [String(rOther._id)] } } }));
    await res('POST /learning/plans {skillGapReportId: {"$in":[random id]}}', await R('POST', '/learning/plans', { body: { skillGapReportId: { $in: [String(new m.Types.ObjectId())] } } }));
    await res('POST /learning/plans {skillGapReportId: {"$where":"1"}}', await R('POST', '/learning/plans', { body: { skillGapReportId: { $where: '1' } } }));
    await res('GET /candidates/x?jobId=a&jobId=b (array)', await R('GET', `/candidates/${U1.user.id}?jobId=${rMine._id}&jobId=${rOther._id}`));
    await res('GET /candidates/x?jobId[$ne]=1 (simple parser: literal key)', await R('GET', `/candidates/${U1.user.id}?jobId[$ne]=1`));
    await res('GET /learning/recommendations?skillGapReportId[$ne]=1', await R('GET', '/learning/recommendations?skillGapReportId[$ne]=1'));
  }, 60000);
});
