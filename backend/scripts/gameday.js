const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const {
  evaluate,
  REQUEST_BUDGET,
  TARGETS,
  countRateLimitResponses,
} = require('./gameday-measurements');

const ROOT = path.resolve(__dirname, '../..');
const API = process.env.GAMEDAY_API_URL || 'http://127.0.0.1:4000';
const AI = process.env.GAMEDAY_AI_URL || 'http://127.0.0.1:5001';
const REPORT = process.env.GAMEDAY_REPORT_PATH || path.join(ROOT, 'backend', 'gameday-results.json');
const TIMELINE = process.env.GAMEDAY_TIMELINE_PATH || path.join(ROOT, 'backend', 'gameday-timeline.json');
// Per-request client timeout of the harness (10 s in CI). Raise it with GAMEDAY_REQUEST_TIMEOUT_MS to MEASURE a slow step instead of aborting it.
const REQUEST_TIMEOUT_MS = Number(process.env.GAMEDAY_REQUEST_TIMEOUT_MS || 10000);
const MONGO_BLOCK_TIME_MS = 1000;
const MONGO_READ_BURST_SIZE = REQUEST_BUDGET.mongoReadBurstRequests;
const LOAD_WINDOW_MS = REQUEST_BUDGET.loadWindowMs;
const STEADY_READ_INTERVAL_MS = REQUEST_BUDGET.steadyReadIntervalMs;
const JOB_STATUS_POLL_INTERVAL_MS = REQUEST_BUDGET.jobStatusPollIntervalMs;
const PROJECT = `gameday-${process.env.GITHUB_RUN_ID || process.pid}`;
const composeArgs = ['compose', '--project-name', PROJECT, '-f', 'docker-compose.yml', '-f', 'docker-compose.gameday.yml'];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let activeReport;
let currentPhase = 'setup';
let lastFaultEndedAt = null;

function compose(...args) {
  execFileSync('docker', [...composeArgs, ...args], { cwd: ROOT, stdio: 'inherit' });
}

function dockerMongo(expression) {
  execFileSync('docker', [...composeArgs, 'exec', '-T', 'mongo', 'mongosh', 'admin', '--quiet', '--eval', expression], {
    cwd: ROOT,
    stdio: 'inherit',
  });
}

function markFaultEnded() {
  lastFaultEndedAt = Date.now();
  return lastFaultEndedAt;
}

function saveReports(report) {
  report.timeline.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  report.rateLimitResponses = countRateLimitResponses(report.timeline, report.faults);
  fs.mkdirSync(path.dirname(REPORT), { recursive: true });
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  fs.mkdirSync(path.dirname(TIMELINE), { recursive: true });
  fs.writeFileSync(TIMELINE, `${JSON.stringify(report.timeline, null, 2)}\n`);
}

async function request(url, { method = 'GET', token, orgId, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (orgId) headers['X-Org-Id'] = orgId;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const startedAt = Date.now();
  const parsedUrl = new URL(url);
  const phase = currentPhase;
  const secondsSinceLastFaultEnded = lastFaultEndedAt === null
    ? null
    : Number(((startedAt - lastFaultEndedAt) / 1000).toFixed(3));
  let status = 0;
  let errorMessage = null;
  try {
    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    status = response.status;
    const text = await response.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (status < 200 || status >= 300) {
      errorMessage = typeof parsed === 'string'
        ? parsed
        : String(parsed?.message || parsed?.error || JSON.stringify(parsed));
    }
    return { status, body: parsed };
  } catch (error) {
    errorMessage = error.message;
    throw error;
  } finally {
    if (activeReport) {
      activeReport.timeline.push({
        timestamp: new Date(startedAt).toISOString(),
        atMs: activeReport.loadStart ? startedAt - activeReport.loadStart : null,
        method,
        route: parsedUrl.pathname,
        status,
        errorMessage,
        phase,
        secondsSinceLastFaultEnded,
      });
    }
  }
}

async function waitFor(label, probe, timeoutMs = 30000, pollIntervalMs = 500) {
  const start = Date.now();
  while (Date.now() - start <= timeoutMs) {
    if (await probe()) return Date.now() - start;
    await sleep(pollIntervalMs);
  }
  throw new Error(`${label} did not recover within ${timeoutMs} ms`);
}

async function waitForApi() {
  return waitFor('API readiness', async () => {
    try {
      return (await request(`${API}/ready`)).status === 200;
    } catch {
      return false;
    }
  }, 120000);
}

async function seedSyntheticUser() {
  const email = `gameday-${Date.now()}@example.test`;
  const signup = await request(`${API}/api/v1/auth/signup`, {
    method: 'POST',
    body: {
      name: 'Synthetic Game Day',
      email,
      password: 'synthetic-gameday-password',
      organizationName: `Game Day ${Date.now()}`,
      role: 'seeker',
    },
  });
  if (signup.status !== 201 || !signup.body?.accessToken) throw new Error(`synthetic signup failed: ${signup.status}`);
  const token = signup.body.accessToken;
  const memberships = await request(`${API}/api/v1/organizations/my-memberships`, { token });
  const orgId = memberships.body?.[0]?.orgId;
  if (memberships.status !== 200 || !orgId) throw new Error('synthetic organization membership was not created');
  return { token, orgId };
}

async function recordRead(report, identity) {
  const start = Date.now();
  let status;
  try {
    const response = await request(`${API}/api/v1/resumes`, identity);
    status = response.status;
  } catch {
    status = 0;
  }
  report.reads.push({ atMs: start - report.loadStart, durationMs: Date.now() - start, status });
}

async function waitUntil(time) {
  const delay = time - Date.now();
  if (delay > 0) await sleep(delay);
}

async function recoverApiRead(identity) {
  return waitFor('authenticated resume read', async () => {
    try {
      return (await request(`${API}/api/v1/resumes`, identity)).status === 200;
    } catch {
      return false;
    }
  }, 30000, 1000);
}

async function collectPostRecoveryReads(report) {
  const recoveryWindowEndMs = Math.max(...report.faults.map((fault) => {
    const faultEndedAtMs = fault.faultEndedAtMs ?? fault.endMs;
    return Math.max(fault.endMs ?? faultEndedAtMs, faultEndedAtMs + TARGETS.recoveryMs);
  }));
  await waitUntil(report.loadStart + recoveryWindowEndMs + 100);
  currentPhase = 'steady-load';

  for (let i = 0; i < REQUEST_BUDGET.postRecoveryReadSamplesPerIdentity; i++) {
    await Promise.all([
      recordRead(report, currentIdentity),
      recordRead(report, jobIdentity),
    ]);
    if (i + 1 < REQUEST_BUDGET.postRecoveryReadSamplesPerIdentity) {
      await sleep(STEADY_READ_INTERVAL_MS);
    }
  }
}

let currentIdentity;
let jobIdentity;
let coldProbeIdentity;

async function injectAiServiceKill(report, coachSessionId) {
  currentPhase = 'fault:ai-service-kill';
  const start = Date.now() - report.loadStart;
  compose('stop', 'ai-service');
  let fallbackWorked = false;
  for (let i = 0; i < 3; i++) {
    const response = await request(`${API}/api/v1/coaching/sessions/${coachSessionId}/messages`, {
      ...currentIdentity,
      method: 'POST',
      body: { message: `Synthetic game-day fallback probe ${i} at ${Date.now()}` },
    });
    if (response.status !== 200 || !response.body?.message?.startsWith('Thanks for sharing that.')) {
      throw new Error(`AI route did not return the JavaScript fallback while the AI service was stopped (status ${response.status})`);
    }
    fallbackWorked = true;
    await sleep(700);
  }
  compose('start', 'ai-service');
  const faultEndedAt = markFaultEnded();
  currentPhase = 'recovery:ai-service-kill';
  const recoveryMs = await waitFor('AI service readiness', async () => {
    try {
      return (await request(`${AI}/ready`)).status === 200;
    } catch {
      return false;
    }
  });
  report.aiFallbackDuringKill = fallbackWorked;
  currentPhase = 'steady-load';
  report.faults.push({
    name: 'ai-service-kill',
    startMs: start,
    faultEndedAtMs: faultEndedAt - report.loadStart,
    endMs: Date.now() - report.loadStart,
    recoveryMs,
  });
}

async function injectRedisRestart(report) {
  currentPhase = 'fault:redis-restart';
  const start = Date.now() - report.loadStart;
  compose('restart', 'redis');
  const faultEndedAt = markFaultEnded();
  currentPhase = 'recovery:redis-restart';
  const recoveryMs = await waitForApi();
  currentPhase = 'steady-load';
  report.faults.push({
    name: 'redis-restart',
    startMs: start,
    faultEndedAtMs: faultEndedAt - report.loadStart,
    endMs: Date.now() - report.loadStart,
    recoveryMs,
  });
}

async function injectMongoSlow(report) {
  // The failpoint delays every `find` command, not every HTTP request. A request whose session
  // and membership cache entries (10 s TTL, see sessionCache.js / membershipCache.js) have expired
  // issues several sequential finds (session, memberships, organization populate, resumes), so it
  // takes about N x the injected delay. The gated burst therefore runs on an identity seeded just
  // before the fault (caches loaded, the one-command path); the cold-cache cost is measured
  // separately on an identity whose caches expired, and reported as a diagnostic, not gated.
  const faultIdentity = await seedSyntheticUser();
  // my-memberships is not tenant-scoped and does not fill the membership cache; one resume read does.
  const warmup = await request(`${API}/api/v1/resumes`, faultIdentity);
  if (warmup.status !== 200) throw new Error(`Mongo-slow warm-up read failed (status ${warmup.status})`);
  currentPhase = 'fault:mongo-slow';
  const start = Date.now() - report.loadStart;
  dockerMongo(`db.adminCommand({configureFailPoint:'failCommand', mode:{times:1000}, data:{failCommands:['find'], blockConnection:true, blockTimeMS:${MONGO_BLOCK_TIME_MS}}})`);
  const mongoReadSamples = Promise.all(
    Array.from({ length: MONGO_READ_BURST_SIZE }, () => recordRead(report, faultIdentity))
  );
  const coldStart = Date.now();
  const coldProbe = request(`${API}/api/v1/resumes`, coldProbeIdentity).then(
    (response) => ({ status: response.status, durationMs: Date.now() - coldStart }),
    () => ({ status: 0, durationMs: Date.now() - coldStart }),
  );
  await sleep(4500);
  await mongoReadSamples;
  const probe = await coldProbe;
  report.mongoSlowDiagnostics = {
    label: 'SIMULATED, single CI-runner stack; not gated',
    injectedDelayMs: MONGO_BLOCK_TIME_MS,
    coldCacheProbe: {
      ...probe,
      approxSequentialFinds: Math.round(probe.durationMs / MONGO_BLOCK_TIME_MS),
    },
  };
  dockerMongo("db.adminCommand({configureFailPoint:'failCommand', mode:'off'})");
  const faultEndedAt = markFaultEnded();
  currentPhase = 'recovery:mongo-slow';
  const recoveryMs = await recoverApiRead(jobIdentity);
  currentPhase = 'steady-load';
  report.faults.push({
    name: 'mongo-slow',
    startMs: start,
    faultEndedAtMs: faultEndedAt - report.loadStart,
    endMs: Date.now() - report.loadStart,
    recoveryMs,
    injectedDelayMs: MONGO_BLOCK_TIME_MS,
  });
}

async function createSyntheticResume(identity = currentIdentity) {
  const created = await request(`${API}/api/v1/resumes`, {
    method: 'POST',
    ...identity,
    body: { title: 'Synthetic game-day resume', summary: 'Synthetic backend engineer profile.', skills: ['Node.js', 'MongoDB'] },
  });
  if (created.status !== 201 || !created.body?.id) throw new Error(`could not create synthetic resume: ${created.status}`);
  return created.body.id;
}

async function startAtsJob(resumeId, identity) {
  const response = await request(`${API}/api/v1/resumes/${resumeId}/ats-score`, {
    method: 'POST',
    ...identity,
    body: {},
  });
  if (response.status !== 202 || !response.body?.jobId) throw new Error(`AI job was not accepted: ${response.status}`);
  return response.body.jobId;
}

async function jobState(jobId, identity) {
  const response = await request(`${API}/api/v1/ai-jobs/${jobId}`, identity);
  if (response.status !== 200) throw new Error(`could not read accepted AI job ${jobId}: ${response.status}`);
  return response.body.status;
}

async function injectQueueBacklog(report, resumeId, identity) {
  currentPhase = 'fault:queue-backlog';
  const start = Date.now() - report.loadStart;
  compose('pause', 'worker');
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(await startAtsJob(resumeId, identity));
  await sleep(4500);
  compose('unpause', 'worker');
  report.queueFaultEndedAt = markFaultEnded();
  currentPhase = 'recovery:queue-backlog';
  const deadline = report.queueFaultEndedAt + 120000;
  const states = new Map(ids.map((id) => [id, { previous: 'queued', retryObserved: false }]));
  const resolved = (state) => ['done', 'failed_needs_review'].includes(state.previous) || state.retryObserved;
  let recoveryMs = null;
  let jobCursor = 0;
  while (Date.now() <= deadline && [...states.values()].some((state) => !resolved(state))) {
    let selected;
    for (let offset = 0; offset < ids.length; offset++) {
      const index = (jobCursor + offset) % ids.length;
      const state = states.get(ids[index]);
      if (!resolved(state)) {
        selected = { id: ids[index], state, index };
        break;
      }
    }
    const status = await jobState(selected.id, identity);
    const observedAt = Date.now() - report.queueFaultEndedAt;
    if (recoveryMs === null && status !== 'queued') recoveryMs = observedAt;
    if (selected.state.previous === 'processing' && status === 'queued') {
      selected.state.retryObserved = true;
      selected.state.elapsedMs = observedAt;
    }
    selected.state.previous = status;
    if (['done', 'failed_needs_review'].includes(status) && selected.state.elapsedMs === undefined) {
      selected.state.elapsedMs = observedAt;
    }
    jobCursor = (selected.index + 1) % ids.length;
    if ([...states.values()].some((state) => !resolved(state))) await sleep(JOB_STATUS_POLL_INTERVAL_MS);
  }
  currentPhase = 'steady-load';
  report.faults.push({
    name: 'queue-backlog',
    startMs: start,
    faultEndedAtMs: report.queueFaultEndedAt - report.loadStart,
    endMs: Date.now() - report.loadStart,
    recoveryMs,
  });
  report.jobs = [...states].map(([id, state]) => ({
    id,
    terminal: ['done', 'failed_needs_review'].includes(state.previous),
    retryObserved: state.retryObserved,
    elapsedMs: state.elapsedMs ?? Date.now() - report.queueFaultEndedAt,
    finalStatus: state.previous,
  }));
}

async function main() {
  const report = {
    label: 'CI runner, simulated incident',
    startedAt: new Date().toISOString(),
    loadWindowMs: LOAD_WINDOW_MS,
    reads: [],
    timeline: [],
    faults: [],
    jobs: [],
    aiFallbackDuringKill: false,
  };
  activeReport = report;
  let stackStarted = false;
  try {
    stackStarted = true;
    compose('up', '--build', '-d');
    await waitForApi();
    currentIdentity = await seedSyntheticUser();
    jobIdentity = await seedSyntheticUser();
    coldProbeIdentity = await seedSyntheticUser();
    const session = await request(`${API}/api/v1/coaching/sessions`, { method: 'POST', ...currentIdentity, body: {} });
    if (session.status !== 201 || !session.body?.id) throw new Error('could not create synthetic coaching session');
    await createSyntheticResume();
    const jobResumeId = await createSyntheticResume(jobIdentity);
    report.loadStart = Date.now();
    currentPhase = 'steady-load';
    const loadEnd = report.loadStart + LOAD_WINDOW_MS;
    const load = (async () => {
      while (Date.now() < loadEnd) {
        await recordRead(report, currentIdentity);
        await sleep(STEADY_READ_INTERVAL_MS);
      }
    })();

    await waitUntil(report.loadStart + 10000);
    await injectAiServiceKill(report, session.body.id);
    await waitUntil(report.loadStart + 20000);
    await injectRedisRestart(report);
    await waitUntil(report.loadStart + 30000);
    await injectMongoSlow(report);
    await waitUntil(report.loadStart + 40000);
    await injectQueueBacklog(report, jobResumeId, jobIdentity);
    await waitUntil(loadEnd);
    await load;
    await collectPostRecoveryReads(report);
    currentPhase = 'complete';
    report.elapsedMs = Date.now() - report.loadStart;
    report.result = evaluate(report);
    report.finishedAt = new Date().toISOString();
    saveReports(report);
    console.log(JSON.stringify(report.result, null, 2));
    if (!report.result.passed) process.exitCode = 1;
  } catch (error) {
    report.failure = error.message;
    report.finishedAt = new Date().toISOString();
    saveReports(report);
    console.error(error);
    process.exitCode = 1;
  } finally {
    if (stackStarted) {
      try {
        compose('down', '-v', '--remove-orphans');
      } catch (error) {
        console.error(`game-day stack cleanup failed: ${error.message}`);
        process.exitCode = 1;
      }
    }
  }
}

if (require.main === module) main();
