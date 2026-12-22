import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// When Stryker's initial run fails, the job summary must name the failing test (it was one line in a 500-line log).
const lines = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/mutation.yml'), 'utf8').split(/\r?\n/);

describe('mutation.yml failing-test step', () => {
  it('extracts the failing test names from a Stryker log', () => {
    const start = lines.findIndex((l) => /- name: Name the failing test/.test(l));
    expect(start).toBeGreaterThan(-1);
    const at = lines.findIndex((l, i) => i > start && /^ {8}run: \|/.test(l));
    const script = lines.slice(at + 1, at + 2).map((l) => l.replace(/^ {10}/, '')).join('\n');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mut-'));
    fs.writeFileSync(
      path.join(dir, 'stryker.log'),
      '\x1b[32m09:06:16 INFO DryRunExecutor\x1b[39m start\n\x1b[91m09:07:13 ERROR DryRunExecutor\x1b[39m One or more tests failed in the initial test run:\n\tfile size gate > no source file is over the limit\n\t\texpected [ x ] to deeply equal []\n\x1b[91m09:07:13 ERROR Stryker\x1b[39m There were failed tests in the initial test run.\n',
    );
    const summary = path.join(dir, 'summary.md');
    const r = spawnSync('bash', ['-c', script], { cwd: dir, env: { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(fs.readFileSync(summary, 'utf8')).toContain('file size gate > no source file is over the limit');
  });
});
