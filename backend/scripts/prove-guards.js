// Takes one guard out of the code at a time, runs the random histories (test/integration/randomHistories.test.js) and puts the file back, so the test is shown to notice each guard. Needs the integration stack (see the test). `node scripts/prove-guards.js [part of a name]`
const fs = require('fs');
const { spawnSync } = require('child_process');
const guards = [
  ['the pipeline map (any move allowed)', 'src/modules/jobs/application.transitions.js', 'return allowedNext(from).includes(to);', 'return true;'],
  ['the application must belong to the job in the URL', 'src/modules/jobs/application.service.js', "if (!application || String(application.jobId) !== String(jobId)) throw ApiError.notFound('Application');", "if (!application) throw ApiError.notFound('Application');"],
  ['the status the caller saw (stale move)', 'src/modules/jobs/application.service.js', 'if (expectedStatus && from !== expectedStatus) throw staleMove(application, expectedStatus);', ''],
  ['the organization in the application lookup', 'src/modules/jobs/application.repository.js', 'return Application.findOne({ _id: applicationId, orgId });', 'return Application.findOne({ _id: applicationId }, null, { allowCrossTenant: true });'],
  ['only a withdrawable status may be withdrawn', 'src/modules/jobs/application.repository.js', "/** @type {any} */ ({ _id: applicationId, candidateUserId, status: { $in: WITHDRAWABLE } }),", "/** @type {any} */ ({ _id: applicationId, candidateUserId }),"],
  ['only the owner may withdraw', 'src/modules/jobs/application.repository.js', "/** @type {any} */ ({ _id: applicationId, candidateUserId, status: { $in: WITHDRAWABLE } }),", "/** @type {any} */ ({ _id: applicationId, status: { $in: WITHDRAWABLE } }),"],
  ['the job lifecycle map (any status change allowed)', 'src/modules/jobs/job.transitions.js', 'return from === to || allowedJobNext(from).includes(to);', 'return true;'],
  ['apply only to an open job', 'src/modules/jobs/job.repository.js', "Job.findOne({ _id: jobId, status: 'open' }, null, { allowCrossTenant: true })", "Job.findOne({ _id: jobId }, null, { allowCrossTenant: true })"],
  ['a second application is refused', 'src/modules/jobs/job.service.js', "if (existing && existing.status !== 'withdrawn') throw ApiError.conflict('You have already applied to this job');", ''],
  ['applying adds to the job count', 'src/modules/jobs/job.repository.js', 'return Job.findOneAndUpdate({ _id: jobId, orgId }, { $inc: { applicantCount: 1 } }, { session });', 'return null;'],
  ['withdrawing takes from the job count', 'src/modules/jobs/job.repository.js', "{ $inc: { applicantCount: -1 } }, { session });", "{ $inc: { applicantCount: 0 } }, { session });"],
];
const only = process.argv[2];
for (const [name, file, from, to] of guards) {
  if (only && !name.includes(only)) continue;
  const original = fs.readFileSync(file, 'utf8');
  const crlf = original.includes('\r\n');
  const text = original.replace(/\r\n/g, '\n');
  if (!text.includes(from)) { console.log(`SKIP (text not found) ${name}`); continue; }
  const changed = text.replace(from, () => to);
  fs.writeFileSync(file, crlf ? changed.replace(/\n/g, '\r\n') : changed);
  let verdict = '?';
  try {
    for (let i = 0; i < 4; i++) {
      const r = spawnSync('npx', ['vitest', 'run', '--config', 'vitest.integration.config.mjs', 'test/integration/randomHistories.test.js'], { encoding: 'utf8', shell: true, env: { ...process.env, HISTORIES: '12' } });
      const out = r.stdout + r.stderr;
      if (/find the runner|reading 'config'/.test(out)) continue;
      const m = /history failed \(seed (\d+)[^)]*\): ([^\n]{0,160})/.exec(out);
      verdict = /Tests\s+1 passed/.test(out) ? 'TEST STILL PASSES' : m ? `fails (seed ${m[1]}): ${m[2]}` : /never reached/.test(out) ? 'fails (a situation no longer reached)' : 'fails';
      break;
    }
  } finally {
    fs.writeFileSync(file, original);
  }
  console.log(`${verdict.startsWith('TEST') ? 'NOT CAUGHT' : 'caught    '} | ${name} | ${verdict}`);
}
