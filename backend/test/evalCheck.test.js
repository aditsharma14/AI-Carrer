import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { spawnWithTimeout } = require('./support/spawnWithTimeout');

const root = path.join(import.meta.dirname, '..');
const RUN_TIMEOUT_MS = 60_000;
// Runs the evaluation as a child process. A stalled child is killed after RUN_TIMEOUT_MS and the test fails with a message that says so
// (it used to run on spawnSync, which blocks until the child exits, so a stall showed up as one very long run and a late failure).
const run = async (...args) => {
  const result = await spawnWithTimeout(process.execPath, ['eval/run.js', '--provider', 'stub', '--embedding', 'stub', ...args], {
    timeoutMs: RUN_TIMEOUT_MS,
    cwd: root,
    env: { ...process.env, LOG_LEVEL: 'error' },
  });
  expect(result.timedOut, `eval/run.js did not finish within ${RUN_TIMEOUT_MS} ms and was killed (stalled machine or hung child process)`).toBe(false);
  return result;
};

describe('evaluation runner (stub provider)', () => {
  it('passes the check against the committed baseline', async () => {
    const result = await run('--check');
    expect(result.stdout).toContain('No regressions.');
    expect(result.status).toBe(0);
  }, RUN_TIMEOUT_MS + 15_000);

  it('fails the check when a metric is worse than the baseline', async () => {
    const baselineFile = path.join(root, 'eval/baselines/stub__stub__stub__stub.json');
    const original = fs.readFileSync(baselineFile, 'utf8');
    const tampered = JSON.parse(original);
    tampered.metrics['parse.skillF1'] = 0.99; // pretend we used to be far better
    fs.writeFileSync(baselineFile, JSON.stringify(tampered));
    try {
      const result = await run('--check');
      expect(result.status).toBe(1);
      expect(result.stdout).toContain('REGRESSED');
    } finally {
      fs.writeFileSync(baselineFile, original);
    }
  }, RUN_TIMEOUT_MS + 15_000);

  it('refuses to check or save a partial run', async () => {
    const result = await run('--limit', '3', '--check');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('subset');
  }, RUN_TIMEOUT_MS + 15_000);
});
