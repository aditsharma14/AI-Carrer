#!/usr/bin/env node
// Operational drills against the real API process, a real MongoDB replica set and a real Redis (docker-compose.integration.yml).
//   node ops/drills/drills.js secret-rotation | mongo-stepdown | worker-kill   [--out docs/evidence/file.json]
// Every process it starts is its own child (stopped at the end by pid); the containers are brought up and removed by the runner.
// Synthetic data only; the AI provider is the stub. Results are measurements of THIS machine, not of production.
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const backend = path.join(root, 'backend');
const composeFile = path.join(root, 'docker-compose.integration.yml');
const PORT = 4300;
const base = `http://127.0.0.1:${PORT}/api/v1`;
const log = (m) => process.stderr.write(`[drill ${new Date().toISOString().slice(11, 19)}] ${m}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const JOBS = Number(process.env.DRILL_JOBS || 60);
const children = [];

const ENV = (extra = {}) => ({
  ...process.env,
  NODE_ENV: 'development', PORT: String(PORT), LOG_LEVEL: 'error',
  MONGODB_URI: 'mongodb://localhost:27117/ai_career_drill_integration?directConnection=true',
  REDIS_HOST: 'localhost', REDIS_PORT: '6380',
  JWT_ACCESS_SECRET: 'drill-access-secret-one-0123456789abcdef', JWT_REFRESH_SECRET: 'drill-refresh-secret-one-0123456789abcdef',
  AI_PROVIDER: 'stub', EMBEDDING_PROVIDER: 'stub', EMAIL_PROVIDER: 'dev',
  RATE_LIMIT_AUTH_MAX: '1000000', RATE_LIMIT_IP_MAX: '1000000', RATE_LIMIT_GENERAL_MAX: '1000000', RATE_LIMIT_AI_MAX: '1000000',
  ...extra,
});

// A fresh private folder per run (mkdtemp creates it 0700), not a predictable file name in the shared temp directory.
const logDir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'drill-logs-'));
function start(script, extra) {
  const log = fs.openSync(path.join(logDir, `${script}.log`), 'a');
  const child = spawn(process.execPath, [path.join(backend, 'src', script)], { cwd: backend, env: ENV(extra), stdio: ['ignore', log, log] });
  children.push(child);
  return child;
}
const stop = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve();
  child.once('exit', resolve);
  child.kill('SIGKILL');
});
async function api(method, url, { token, body, cookie } = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(base + url, {
      method, signal: AbortSignal.timeout(10000),
      headers: { 'x-requested-with': 'XMLHttpRequest', ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, ms: Date.now() - t0, cookie: (res.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ') };
  } catch (err) {
    return { status: 0, error: err.name, ms: Date.now() - t0 };
  }
}
async function waitReady(max = 150000) {
  const t0 = Date.now();
  while (Date.now() - t0 < max) {
    const r = await api('GET', '/../../ready').catch(() => ({ status: 0 }));
    if (r.status === 200) return Date.now() - t0;
    await sleep(250);
  }
  throw new Error('API never became ready');
}
const compose = (...a) => spawnSync('docker', ['compose', '-f', composeFile, ...a], { encoding: 'utf8' });
const email = () => `drill-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.test`;
const PASSWORD = 'a-Long-passw0rd-for-drills';
async function signup() {
  const e = email();
  const r = await api('POST', '/auth/signup', { body: { name: 'Drill User', email: e, password: PASSWORD, organizationName: 'Drill Org', role: 'org_admin' } });
  if (r.status !== 201) throw new Error(`signup ${r.status}`);
  return { email: e, token: r.json.accessToken, cookie: r.cookie };
}

const drills = {
  async 'secret-rotation'() {
    let api1 = start('server.js');
    log('api starting');
    await waitReady();
    log('api ready');
    const s = await signup();
    log('signed up');
    const before = {
      me: (await api('GET', '/auth/me', { token: s.token })).status,
      refresh: (await api('POST', '/auth/refresh', { cookie: s.cookie })).status,
    };
    log('stopping api');
    await stop(api1);
    log('api stopped');
    const t0 = Date.now();
    api1 = start('server.js', { JWT_ACCESS_SECRET: 'drill-access-secret-two-0123456789abcdef', JWT_REFRESH_SECRET: 'drill-refresh-secret-two-0123456789abcdef' });
    const readyMs = await waitReady();
    const after = {
      oldAccessToken: (await api('GET', '/auth/me', { token: s.token })).status,
      oldRefreshCookie: (await api('POST', '/auth/refresh', { cookie: s.cookie })).status,
    };
    const login = await api('POST', '/auth/login', { body: { email: s.email, password: PASSWORD } });
    after.login = login.status;
    after.meWithNewToken = (await api('GET', '/auth/me', { token: login.json?.accessToken })).status;
    return { before, restartToReadyMs: readyMs, rotationTotalMs: Date.now() - t0, after };
  },

  async 'mongo-stepdown'() {
    start('server.js');
    await waitReady();
    const s = await signup();
    const log = [];
    const t0 = Date.now();
    const DURATION = 45000;
    let stepdownAt = null;
    let stepdownOut = null;
    let i = 0;
    while (Date.now() - t0 < DURATION) {
      if (!stepdownAt && Date.now() - t0 > 10000) {
        stepdownAt = Date.now() - t0;
        stepdownOut = spawnSync('docker', ['exec', 'ai-career-integration-mongo-1', 'mongosh', '--quiet', '--eval', 'try { printjson(db.adminCommand({ replSetStepDown: 8, force: true })) } catch (e) { print("stepDown: " + e.message) }'], { encoding: 'utf8' }).stdout.trim().slice(0, 200);
      }
      const write = i % 2 === 0;
      const r = write
        ? await api('POST', '/resumes', { token: s.token, body: { title: `Drill resume ${i}`, skills: ['node'] } })
        : await api('GET', '/resumes', { token: s.token });
      log.push({ t: Date.now() - t0, op: write ? 'write' : 'read', status: r.status, ms: r.ms });
      i++;
      await sleep(150);
    }
    const bad = log.filter((x) => x.status === 0 || x.status >= 500);
    const afterStepdown = log.filter((x) => x.t >= stepdownAt);
    const firstBad = bad[0]?.t ?? null;
    const lastBad = bad.length ? bad[bad.length - 1].t : null;
    const firstOkAfterLastBad = lastBad === null ? null : log.find((x) => x.t > lastBad && x.status < 500 && x.status !== 0)?.t ?? null;
    const slow = (arr) => arr.length ? Math.max(...arr.map((x) => x.ms)) : null;
    return {
      stepdownAtMs: stepdownAt, stepdownOutput: stepdownOut, requests: log.length, failed: bad.length,
      failedByOp: { read: bad.filter((x) => x.op === 'read').length, write: bad.filter((x) => x.op === 'write').length },
      firstFailureMs: firstBad, lastFailureMs: lastBad, outageWindowMs: lastBad === null ? 0 : lastBad - firstBad, firstSuccessAfterOutageMs: firstOkAfterLastBad,
      slowestRequestMsBeforeStepdown: slow(log.filter((x) => x.t < stepdownAt)), slowestRequestMsAfterStepdown: slow(afterStepdown),
      failedStatuses: Object.fromEntries([...new Set(bad.map((x) => x.status))].map((st) => [st, bad.filter((x) => x.status === st).length])),
    };
  },

  async 'worker-kill'() {
    start('server.js');
    await waitReady();
    const s = await signup();
    const resume = await api('POST', '/resumes', { token: s.token, body: { title: 'Drill resume', skills: ['node', 'react'], experience: [{ title: 'Dev', company: 'X', startDate: '2020-01' }] } });
    const resumeId = resume.json?.id || resume.json?._id;
    const submitted = [];
    // Enough jobs that the worker is still in the middle of the queue when it is killed (the stub provider makes each job very short).
    for (let k = 0; k < JOBS; k++) {
      const r = await api('POST', `/resumes/${resumeId}/ats-score`, { token: s.token, body: {} });
      submitted.push({ status: r.status, jobId: r.json?.jobId });
    }
    const t0 = Date.now();
    let worker = start('worker.js');
    // kill the worker as soon as the first job has left 'queued' (it is working through the queue)
    const ids0 = submitted.map((x) => x.jobId).filter(Boolean);
    for (let n = 0; n < 400; n++) {
      const st = (await api('GET', `/ai-jobs/${ids0[0]}`, { token: s.token })).json?.status;
      if (st && st !== 'queued') break;
      await sleep(10);
    }
    await stop(worker);
    const killedAt = Date.now() - t0;
    const ids = submitted.map((x) => x.jobId).filter(Boolean);
    const atKill = {};
    for (const id of ids) {
      const st = (await api('GET', `/ai-jobs/${id}`, { token: s.token })).json?.status;
      atKill[st] = (atKill[st] || 0) + 1;
    }
    // A drill that kills nothing proves nothing (audit round 1, m3): the rows a dead worker leaves behind are 'processing'. With none, fail.
    if (!(atKill.processing > 0)) {
      throw new Error(`no job was processing when the worker was killed (states: ${JSON.stringify(atKill)}); the kill proved nothing, run it again or raise DRILL_JOBS`);
    }
    // A short lease and sweep interval so the recovery is measured in seconds (the defaults are 10 minutes and 60 s, see docs/DRILLS.md).
    const restartedAt = Date.now();
    worker = start('worker.js', { AI_JOB_LEASE_MS: '20000', QUEUE_SWEEP_INTERVAL_MS: '5000' });
    const states = {};
    let done = false;
    let firstBackToQueuedMs = null; // the first time a row the dead worker held is 'queued' again: the lease ran out and the sweeper acted
    while (!done && Date.now() - t0 < 150000) {
      for (const id of ids) states[id] = (await api('GET', `/ai-jobs/${id}`, { token: s.token })).json?.status;
      if (firstBackToQueuedMs === null && ids.some((id) => states[id] === 'queued')) firstBackToQueuedMs = Date.now() - restartedAt;
      done = ids.length > 0 && ids.every((id) => ['done', 'failed', 'failed_needs_review'].includes(states[id]));
      if (!done) await sleep(500);
    }
    return {
      submitted: submitted.map((x) => x.status), jobs: ids.length, workerKilledAfterMs: killedAt, statesRightAfterKill: atKill,
      finalStates: Object.values(states).reduce((acc, st) => ({ ...acc, [st]: (acc[st] || 0) + 1 }), {}), allTerminalAfterMs: done ? Date.now() - t0 : null,
      restartedAfterMs: restartedAt - t0, firstBackToQueuedAfterRestartMs: firstBackToQueuedMs, allTerminalAfterRestartMs: done ? Date.now() - restartedAt : null,
      lost: ids.length - Object.values(states).filter((x) => x).length,
    };
  },
};

async function main() {
  const name = process.argv[2];
  if (!drills[name]) { console.error(`usage: drills.js ${Object.keys(drills).join(' | ')} [--out file]`); process.exit(2); }
  const outIdx = process.argv.indexOf('--out');
  const up = compose('up', '-d', '--wait', 'mongo', 'redis');
  if (up.status !== 0) { console.error(up.stderr); process.exit(1); }
  let result;
  let failure = null;
  try { result = await drills[name](); } catch (err) { failure = err.message; }
  for (const c of children) await stop(c);
  compose('down');
  const out = { drill: name, ranAt: new Date().toISOString(), host: 'one Windows machine, Docker Desktop, API and worker as local node processes', ...(failure ? { error: failure } : {}), result };
  const text = `${JSON.stringify(out, null, 2)}\n`;
  if (outIdx > 0) fs.writeFileSync(path.resolve(process.argv[outIdx + 1]), text);
  console.log(text);
  process.exit(failure ? 1 : 0);
}
main();
