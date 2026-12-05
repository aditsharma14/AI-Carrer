#!/usr/bin/env node
// Runs the FULL integration suite locally the way the CI `integration` job does (docs/INTEGRATION_TESTING.md):
//   pass 1  flags off
//   pass 2  AI service flags on, the Python service UP (it must have served the calls)
//   pass 3  AI service flags on, the service DOWN (the JavaScript fallback must have served them)
//   last    the Redis outage test (it shuts Redis down, so nothing may run after it)
// MongoDB (a replica set), Redis and the service come from docker-compose.integration.yml and are removed afterwards (--keep leaves them up).
// Needs Docker. It prints the "Test Files" and "Tests" line of every pass and exits non-zero if any pass fails.
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..', '..');
const backend = path.join(root, 'backend');
const compose = ['compose', '-f', path.join(root, 'docker-compose.integration.yml')];
const keep = process.argv.includes('--keep');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const BASE = {
  INTEGRATION_MONGODB_URI: 'mongodb://localhost:27117/ai_career_integration?directConnection=true',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6380',
};
const FLAGS = { AI_SERVICE_SECRET: 'ci-integration-secret', AI_SERVICE_MATCH: 'true', AI_SERVICE_RETRIEVAL: 'true', AI_SERVICE_LLM: 'true', AI_SERVICE_PARSE: 'true', AI_SERVICE_COACH: 'true', AI_SERVICE_AGENT: 'true' };

function run(cmd, args, { env = {}, cwd = backend, capture = false, shell = false } = {}) {
  return spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell, maxBuffer: 1 << 28 });
}
const strip = (s) => s.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), ''); // drop terminal colour codes

const results = [];
function pass(name, script, env) {
  console.log(`\n=== ${name} ===`);
  const r = run(npm, ['run', script], { env: { ...BASE, ...env }, capture: true, shell: process.platform === 'win32' });
  const out = strip(`${r.stdout}${r.stderr}`);
  const lines = out.split('\n').filter((l) => /^\s*(Test Files|Tests)\s/.test(l)).map((l) => l.trim());
  console.log(lines.join('\n') || out.split('\n').slice(-15).join('\n'));
  results.push({ name, ok: r.status === 0, lines });
  if (r.status !== 0) console.log(out.split('\n').filter((l) => /FAIL|×|AssertionError/.test(l)).slice(0, 20).join('\n'));
}

function main() {
  if (run('docker', ['--version'], { capture: true }).status !== 0) {
    console.error('Docker is required (see docs/INTEGRATION_TESTING.md).');
    return 2;
  }
  console.log('Starting MongoDB (replica set), Redis and the AI service...');
  if (run('docker', [...compose, 'up', '-d', '--build', '--wait']).status !== 0) return 2;
  try {
    pass('pass 1: flags off', 'test:integration', {});
    pass('pass 2: flags on, service up', 'test:integration', { ...FLAGS, AI_SERVICE_URL: 'http://127.0.0.1:5101', AI_SERVICE_EXPECT: 'service' });
    pass('pass 3: flags on, service down', 'test:integration', { ...FLAGS, AI_SERVICE_URL: 'http://127.0.0.1:5999', AI_SERVICE_EXPECT: 'fallback' });
    pass('redis outage (last: it stops Redis)', 'test:integration:redis-down', { INTEGRATION_ALLOW_REDIS_SHUTDOWN: '1' });
  } finally {
    if (!keep) run('docker', [...compose, 'down', '-v']);
  }
  console.log('\n=== summary ===');
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  ${r.lines.join(' | ')}`);
  return results.every((r) => r.ok) ? 0 : 1;
}

process.exit(main());
