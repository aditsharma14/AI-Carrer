// R8. A 60-second load test of the running stack, with SLO assertions. Synthetic users only.
//   STAGING_API_URL=http://127.0.0.1:4000 node scripts/staging-load.js
// Setup signs up IDENTITIES seekers (each gets a resume). Then each identity runs a closed loop for SECONDS: mostly reads, a little
// profile read, and one queued ATS-score request about every ATS_EVERY_MS. Think times keep every caller under the API's own limits
// (120 general and 10 AI requests a minute per caller, 3000 a minute per address), so a 429 here is a finding, not load shaping.
// After the window it waits for every accepted job to reach a terminal state. Then it asserts the proposed SLOs of docs/SLOS.md:
//   availability  >= 99.5% of requests are not 5xx (a refused connection or a timeout counts as a failure)
//   latency       p95 of the non-AI requests under 2000 ms
//   jobs          every accepted background job terminal within 120 s of the end of the window
//   limits        zero 429s (otherwise the latency numbers describe the limiter)
// Writes staging-results.json. Numbers are from the machine that ran this (a CI runner is a 2-4 vCPU VM): NOT production.
const fs = require('node:fs');
const path = require('node:path');

const API = process.env.STAGING_API_URL || 'http://127.0.0.1:4000';
const SECONDS = Number(process.env.STAGING_SECONDS || 60);
const IDENTITIES = Number(process.env.STAGING_IDENTITIES || 6);
const THINK_MS = Number(process.env.STAGING_THINK_MS || 800);
const ATS_EVERY_MS = 10_000;
const SLO = { availability: 0.995, p95Ms: 2000, jobTerminalMs: 120_000 };
const OUT = process.env.STAGING_RESULTS_PATH || path.join(__dirname, '..', 'staging-results.json');
const TERMINAL = new Set(['done', 'failed_needs_review']); // the AiJob model's terminal states

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : null);

const samples = []; // { op, ai, status, ms }
async function call(op, ai, identity, method, p, body) {
  const started = performance.now();
  let status = 0;
  let json = null;
  try {
    const res = await fetch(`${API}/api/v1${p}`, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${identity.token}`, 'x-org-id': identity.orgId },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    status = res.status;
    json = await res.json().catch(() => null);
  } catch { /* status stays 0: counted as a failure */ }
  samples.push({ op, ai, status, ms: performance.now() - started });
  return { status, json };
}

async function signup(i) {
  const res = await fetch(`${API}/api/v1/auth/signup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: `Staging Load ${i}`, email: `staging-load-${Date.now()}-${i}@example.test`, password: 'synthetic-staging-password', organizationName: `Staging Load ${i} ${Date.now()}`, role: 'seeker' }),
  });
  const body = await res.json();
  if (res.status !== 201 || !body.accessToken) throw new Error(`signup failed: ${res.status}`);
  const memberships = await (await fetch(`${API}/api/v1/organizations/my-memberships`, { headers: { authorization: `Bearer ${body.accessToken}` } })).json();
  const identity = { token: body.accessToken, orgId: memberships[0].orgId };
  const resume = await fetch(`${API}/api/v1/resumes`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${identity.token}`, 'x-org-id': identity.orgId },
    body: JSON.stringify({ title: 'Synthetic staging resume', summary: 'Synthetic backend engineer profile.', skills: ['Node.js', 'MongoDB'] }),
  });
  const created = await resume.json();
  if (resume.status !== 201 || !created.id) throw new Error(`resume failed: ${resume.status}`);
  return { ...identity, resumeId: created.id, jobs: [] };
}

async function loop(identity, endAt) {
  let lastAts = 0;
  let n = 0;
  while (Date.now() < endAt) {
    n += 1;
    if (Date.now() - lastAts > ATS_EVERY_MS) {
      lastAts = Date.now();
      const r = await call('POST ats-score', true, identity, 'POST', `/resumes/${identity.resumeId}/ats-score`, {});
      if (r.status === 202 && r.json?.jobId) identity.jobs.push(r.json.jobId);
    } else if (n % 5 === 0) {
      await call('GET auth/me', false, identity, 'GET', '/auth/me');
    } else if (n % 5 === 1) {
      await call('GET resumes/:id', false, identity, 'GET', `/resumes/${identity.resumeId}`);
    } else {
      await call('GET resumes', false, identity, 'GET', '/resumes');
    }
    await sleep(THINK_MS);
  }
}

async function main() {
  const identities = [];
  for (let i = 0; i < IDENTITIES; i += 1) identities.push(await signup(i));
  console.log(`setup: ${identities.length} synthetic identities, each with a resume`);

  const started = Date.now();
  await Promise.all(identities.map((id) => loop(id, started + SECONDS * 1000)));
  const windowMs = Date.now() - started;

  // Every accepted job must reach a terminal state.
  const jobs = identities.flatMap((id) => id.jobs.map((jobId) => ({ id, jobId })));
  const drainStart = Date.now();
  let pending = jobs;
  const terminalAt = [];
  let failedJobs = 0;
  while (pending.length && Date.now() - drainStart < SLO.jobTerminalMs) {
    const next = [];
    for (const j of pending) {
      const r = await fetch(`${API}/api/v1/ai-jobs/${j.jobId}`, { headers: { authorization: `Bearer ${j.id.token}`, 'x-org-id': j.id.orgId } }).then((x) => x.json()).catch(() => null);
      if (r && TERMINAL.has(r.status)) {
        terminalAt.push(Date.now() - drainStart);
        if (r.status === 'failed_needs_review') failedJobs += 1;
      }
      else next.push(j);
    }
    pending = next;
    if (pending.length) await sleep(1000);
  }

  const non5xx = samples.filter((s) => s.status > 0 && s.status < 500).length;
  const nonAi = samples.filter((s) => !s.ai && s.status > 0).map((s) => s.ms).sort((a, b) => a - b);
  const byStatus = samples.reduce((m, s) => ({ ...m, [s.status]: (m[s.status] || 0) + 1 }), {});
  const results = {
    label: 'CI runner, not production. Synthetic data, stub AI provider.',
    config: { seconds: SECONDS, identities: IDENTITIES, thinkMs: THINK_MS, atsEveryMs: ATS_EVERY_MS },
    windowMs,
    requests: samples.length,
    requestsPerSecond: Number((samples.length / (windowMs / 1000)).toFixed(2)),
    statusCounts: byStatus,
    availability: Number((non5xx / samples.length).toFixed(5)),
    nonAiLatencyMs: { p50: pct(nonAi, 50), p95: pct(nonAi, 95), p99: pct(nonAi, 99), max: nonAi.at(-1), samples: nonAi.length },
    jobs: { accepted: jobs.length, terminal: terminalAt.length, failedNeedsReview: failedJobs, notTerminal: pending.length, slowestTerminalMs: terminalAt.length ? Math.max(...terminalAt) : null },
    slo: SLO,
  };
  const failures = [];
  if (results.availability < SLO.availability) failures.push(`availability ${results.availability} < ${SLO.availability}`);
  if (results.nonAiLatencyMs.p95 === null || results.nonAiLatencyMs.p95 >= SLO.p95Ms) failures.push(`non-AI p95 ${results.nonAiLatencyMs.p95} ms >= ${SLO.p95Ms} ms`);
  if (!jobs.length) failures.push('no background job was accepted: the jobs SLO was not exercised');
  if (pending.length) failures.push(`${pending.length} accepted job(s) not terminal after ${SLO.jobTerminalMs} ms`);
  if (failedJobs) failures.push(`${failedJobs} job(s) ended failed_needs_review on the stub provider`);
  if (byStatus[429]) failures.push(`${byStatus[429]} request(s) were rate limited (429): the numbers would describe the limiter`);
  results.failures = failures;
  fs.writeFileSync(OUT, `${JSON.stringify(results, null, 2)}\n`);
  console.log(JSON.stringify(results, null, 2));
  if (failures.length) {
    console.error(`SLO assertions FAILED:\n - ${failures.join('\n - ')}`);
    process.exit(1);
  }
  console.log('SLO assertions passed (CI runner, not production)');
}
main().catch((err) => { console.error(err.stack || err.message); process.exit(1); });
