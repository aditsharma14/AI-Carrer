import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// The scheduled eval run crashed when the repository had no keys: the "keys" step ran first, with the job default working-directory
// `backend`, before checkout had created that folder. The step must run in a folder that exists before checkout, and with no keys it must
// skip and succeed.
const text = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows/eval.yml'), 'utf8');
const lines = text.split(/\r?\n/);

function keysStep() {
  const start = lines.findIndex((l) => /^ {6}- name: Skip the scheduled run/.test(l));
  expect(start, 'keys step present').toBeGreaterThan(-1);
  let end = lines.findIndex((l, i) => i > start && /^ {6}- /.test(l));
  if (end === -1) end = lines.length;
  return lines.slice(start, end);
}

describe('eval.yml keys step', () => {
  it('is the first step and sets a working directory that exists before checkout', () => {
    const stepsAt = lines.findIndex((l) => /^ {4}steps:\s*$/.test(l));
    expect(lines[stepsAt + 1]).toMatch(/Skip the scheduled run/);
    const wd = keysStep().find((l) => /^ {8}working-directory:/.test(l));
    expect(wd, 'the step must override the job default working-directory (backend)').toBeDefined();
    expect(wd).toMatch(/working-directory:\s*\.\s*$/);
  });

  it('with no keys on a scheduled run it succeeds and reports skip=true (run in an empty folder, as before checkout)', () => {
    const step = keysStep();
    const at = step.findIndex((l) => /^ {8}run: \|/.test(l));
    const script = step.slice(at + 1).map((l) => l.replace(/^ {10}/, '')).join('\n').replace(/\$\{\{ github\.event_name \}\}/g, 'schedule');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evalkeys-'));
    const out = path.join(dir, 'out.txt');
    const r = spawnSync('bash', ['-c', script], { cwd: dir, env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, GROQ_API_KEY: '', HF_TOKEN: '' }, encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/skipped: no GROQ_API_KEY/);
    expect(fs.readFileSync(out, 'utf8')).toMatch(/skip=true/);
  });
});
