// Seeds a local stack with SYNTHETIC data through the real HTTP API (no direct database writes, so the seed exercises the same
// validation, tenancy and audit paths as a user). Safe to run twice: existing accounts are logged in, and jobs are not duplicated.
//   node scripts/seed-dev.js [--api http://localhost:4000]
// Creates: one hiring organisation (admin), one job seeker, three open jobs. Passwords are fixed dev values for LOCAL use only.
const API = (() => { const i = process.argv.indexOf('--api'); return (i > 0 ? process.argv[i + 1] : process.env.API_URL || 'http://localhost:4000').replace(/\/$/, ''); })();
const BASE = `${API}/api/v1`;

const ACCOUNTS = [
  { name: 'Demo Recruiter', email: 'recruiter@demo.example', password: 'Demo-Recruiter-2026!', organizationName: 'Demo Hiring Co', role: 'org_admin' },
  { name: 'Demo Seeker', email: 'seeker@demo.example', password: 'Demo-Seeker-2026!', organizationName: 'Demo Seeker', role: 'seeker' },
];
const JOBS = [
  { title: 'Backend Engineer', location: 'Remote', employmentType: 'full_time', description: 'Build and run Node.js services backed by MongoDB and Redis. Own reliability and cost of the queue workers.', status: 'open' },
  { title: 'Frontend Engineer', location: 'Bengaluru', employmentType: 'full_time', description: 'Build React screens with accessible, tested components and a fast first load for hiring teams.', status: 'open' },
  { title: 'Data Analyst Intern', location: 'Remote', employmentType: 'internship', description: 'Support hiring analytics: clean data, build dashboards, and write up findings for the team.', status: 'open' },
];

async function call(method, path, { body, token, key } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(key ? { 'idempotency-key': key } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}
const tokenOf = (data) => data?.accessToken || data?.data?.accessToken || data?.tokens?.accessToken;

async function session(account) {
  let r = await call('POST', '/auth/signup', { body: account });
  if (r.status >= 400) r = await call('POST', '/auth/login', { body: { email: account.email, password: account.password } });
  if (r.status >= 400 || !tokenOf(r.data)) throw new Error(`could not sign in ${account.email}: HTTP ${r.status}`);
  return tokenOf(r.data);
}

async function main() {
  const health = await fetch(`${API}/ready`).catch(() => null);
  if (!health) throw new Error(`API not reachable at ${API}`);
  const tokens = [];
  for (const a of ACCOUNTS) { tokens.push(await session(a)); console.log(`account ready: ${a.email} (${a.role})`); }
  const existing = await call('GET', '/jobs', { token: tokens[0] });
  const titles = new Set((existing.data?.data || existing.data?.items || existing.data?.jobs || []).map((j) => j.title));
  for (const job of JOBS) {
    if (titles.has(job.title)) { console.log(`job exists: ${job.title}`); continue; }
    const r = await call('POST', '/jobs', { body: job, token: tokens[0], key: `seed-${job.title}` });
    console.log(`${r.status < 400 ? 'job created' : `job FAILED (HTTP ${r.status})`}: ${job.title}`);
  }
  console.log('\nSign in with recruiter@demo.example / Demo-Recruiter-2026! or seeker@demo.example / Demo-Seeker-2026! (local only).');
}

if (require.main === module) main().catch((e) => { console.error(`seed failed: ${e.message}`); process.exit(1); });
module.exports = { ACCOUNTS, JOBS };
