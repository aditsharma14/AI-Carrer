// node ../docs/audit/round-2/raw/mutants.js   (from backend/). Applies one hand-made mutant at a time to the lease code, runs the tests that claim to cover it, restores with git checkout.
const fs = require('fs'); const { spawnSync } = require('child_process');
const env = { ...process.env, INTEGRATION_MONGODB_URI: 'mongodb://localhost:27117/ai_career_integration?directConnection=true', REDIS_HOST: 'localhost', REDIS_PORT: '6380', LOG_LEVEL: 'error' };
const REPO = 'src/modules/aiJobs/aiJob.repository.js', RUN = 'src/queue/runAiJob.js', SW = 'src/queue/sweeper.js';
const M = [
  ['M1 complete ignores the claim token', REPO, "{ _id: jobId, orgId, status: 'processing', claimToken },\n      { $set: { status: 'done'", "{ _id: jobId, orgId, status: 'processing' },\n      { $set: { status: 'done'"],
  ['M2 heartbeat ignores the claim token', REPO, "{ _id: jobId, orgId, status: 'processing', claimToken }, { $set: { heartbeatAt", "{ _id: jobId, orgId, status: 'processing' }, { $set: { heartbeatAt"],
  ['M3 reclaimExpired does not count the reclaim', REPO, "$set: { status: 'queued', claimToken: null, lastError: 'the worker holding this job was lost (its lease ran out); queued again' }, $inc: { reclaims: 1 } }", "$set: { status: 'queued', claimToken: null, lastError: 'the worker holding this job was lost (its lease ran out); queued again' } }"],
  ['M4 takeover keeps the old claim token', REPO, "{ $set: { claimToken: randomUUID() }, $inc: { attempts: 1, reclaims: 1 } }", "{ $set: { }, $inc: { attempts: 1, reclaims: 1 } }"],
  ['M5 onFinalFailure runs although the claim was lost (R2 reverted)', RUN, "else if (onFinalFailure) await onFinalFailure(data, err);", "if (onFinalFailure) await onFinalFailure(data, err);"],
  ['M6 sweeper does not run the cleanup of a stopped job (R1 reverted)', SW, "await runFinalFailure(route.queueName,", "void (route.queueName,"],
  ['M7 failExhausted ignores the reclaim count', REPO, "updatedAt: { $lt: cutoff }, reclaims: { $gte: maxReclaims } },", "updatedAt: { $lt: cutoff } },"],
  ['M8 release ignores the claim token', REPO, "{ _id: jobId, orgId, status: 'processing', claimToken },\n      { $set: { status: 'queued', lastError", "{ _id: jobId, orgId, status: 'processing' },\n      { $set: { status: 'queued', lastError"],
  ['M9 heartbeat interval is the whole lease', RUN, "const every = env.queue.heartbeatMs || Math.floor(env.queue.leaseMs / 3);", "const every = env.queue.leaseMs;"],
  ['M10 requeueFailed does not reset reclaims (R3 reverted)', REPO, "attempts: 0, reclaims: 0, error: null", "attempts: 0, error: null"],
  ['M11 sweeper does not remove a finished BullMQ job before re-adding a reclaimed row', SW, "if (state === 'failed' || state === 'completed') await old.remove();", "if (false) await old.remove();"],
  ['M12 markFailed with a token also fails rows it does not hold', REPO, "claimToken ? { _id: jobId, orgId, status: 'processing', claimToken } :", "claimToken ? { _id: jobId, orgId } :"],
  ['M13 heartbeat stops looking at the result (never learns the claim is lost)', RUN, "if (!still) {", "if (false) {"],
  ['M14 the reclaim limit is never applied by the worker takeover', REPO, "reclaims: { $not: { $gte: maxReclaims } } },\n      { $set: { claimToken: randomUUID() }", "},\n      { $set: { claimToken: randomUUID() }"],
  ['M15 startup check removed: heartbeat may equal the lease', 'src/config/envSchema.js', "if (Number(beat) * 3 <= lease) return [];", "return [];"],
];
const SUITES = [
  { name: 'unit', cfg: null, files: ['test/runAiJob.test.js', 'test/sweeperRoutes.test.js', 'test/envSchema.test.js'] },
  { name: 'integration-fast', cfg: 'vitest.integration.config.mjs', files: ['test/integration/repositoryTransitions.test.js', 'test/integration/finalFailure.test.js', 'test/integration/sweeper.test.js'] },
  { name: 'integration-lease', cfg: 'vitest.integration.config.mjs', files: ['test/integration/leaseHeartbeat.test.js'] },
];
function run(s) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const args = ['vitest', 'run', '--pool=vmForks', ...(s.cfg ? ['--config', s.cfg] : []), ...s.files];
    const r = spawnSync('npx.cmd', args, { env, encoding: 'utf8', shell: true, maxBuffer: 1 << 28 });
    const out = (r.stdout + r.stderr).replace(/\x1b\[[0-9;]*m/g, '');
    const t = /Tests\s+(?:(\d+) failed \| )?(?:(\d+) passed)?/.exec(out);
    if (!t) { continue; } // start-up flake: no test line
    return { failed: Number(t[1] || 0), passed: Number(t[2] || 0), names: [...out.matchAll(/FAIL\s+(.*)/g)].map((x) => x[1]).slice(0, 4) };
  }
  return { failed: -1, passed: 0, names: ['no result after 3 starts'] };
}
const results = [];
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
for (const [name, file, from, to] of M) {
  if (only && !only.some((o) => name.startsWith(o + ' '))) continue;
  const src = fs.readFileSync(file, 'utf8'); const n = src.split(from).length - 1;
  if (n !== 1) { results.push({ name, error: `pattern found ${n} times` }); console.log(name, 'PATTERN', n); continue; }
  fs.writeFileSync(file, src.replace(from, () => to));
  const res = { name, killedBy: [] , detail: {} };
  try {
    for (const s of SUITES) { const r = run(s); res.detail[s.name] = r; if (r.failed !== 0) { res.killedBy.push(s.name); break; } } // stop at the first suite that kills it
  } finally { spawnSync('git', ['checkout', '--', file]); }
  res.verdict = res.killedBy.length ? 'KILLED by ' + res.killedBy.join(',') : 'SURVIVED all three suites';
  console.log(res.name, '=>', res.verdict, JSON.stringify(res.detail));
  results.push(res);
}
fs.writeFileSync('../docs/audit/round-2/raw/mutants-results.json', JSON.stringify(results, null, 1));
