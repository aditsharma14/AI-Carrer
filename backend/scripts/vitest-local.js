#!/usr/bin/env node
// `npm run test:local`: vitest with a guard for a local-only failure seen on one Windows machine on 20 Dec 2026 (docs/TECHNICAL_DEBT.md FLAKE-2).
// Every test file failed to start with "Cannot read properties of undefined (reading 'config')" or "Vitest failed to find the runner" ("Tests  no tests"),
// for about two hours, then stopped without any change; CI never showed it. This wrapper runs vitest, and ONLY when that exact signature appears
// (no test ran at all) it saves a diagnostic snapshot to .vitest-diagnostics/ (processes, memory, temp dir, node version) and tries again, up to 4 times.
// A real test failure is never retried: if any test ran, the result is final.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const args = process.argv.slice(2);
const SIGNATURE = /Tests\s+no tests|failed to find the (runner|current suite)|reading 'config'/;
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function snapshot(attempt, output) {
  const dir = path.join(__dirname, '..', '.vitest-diagnostics');
  fs.mkdirSync(dir, { recursive: true });
  const ps = process.platform === 'win32'
    ? spawnSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process -Filter "Name=\'node.exe\' or Name=\'docker.exe\'" | Select ProcessId,Name,@{n=\'cmd\';e={$_.CommandLine}} | Format-List | Out-String -Width 300'], { encoding: 'utf8' }).stdout
    : spawnSync('ps', ['aux'], { encoding: 'utf8' }).stdout;
  const body = [`time ${new Date().toISOString()}`, `attempt ${attempt}`, `node ${process.version}`, `free memory MB ${Math.round(os.freemem() / 1048576)} of ${Math.round(os.totalmem() / 1048576)}`,
    `tmpdir ${os.tmpdir()} entries ${fs.readdirSync(os.tmpdir()).length}`, `cpus ${os.cpus().length}`, '--- processes', ps || '', '--- vitest output (tail)', output.split('\n').slice(-60).join('\n')].join('\n');
  fs.writeFileSync(path.join(dir, `attempt-${Date.now()}.txt`), body);
}

let last = 1;
for (let attempt = 1; attempt <= 4; attempt += 1) {
  const r = spawnSync(npx, ['vitest', 'run', ...args], { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 1 << 28 });
  const out = `${r.stdout}${r.stderr}`;
  last = r.status ?? 1;
  if (!SIGNATURE.test(out)) {
    process.stdout.write(out);
    process.exit(last);
  }
  snapshot(attempt, out);
  console.error(`vitest-local: no test could start (attempt ${attempt} of 4); diagnostics saved in backend/.vitest-diagnostics/`);
}
console.error('vitest-local: the startup failure persisted; see backend/.vitest-diagnostics/ and docs/TECHNICAL_DEBT.md FLAKE-2');
process.exit(last || 1);
