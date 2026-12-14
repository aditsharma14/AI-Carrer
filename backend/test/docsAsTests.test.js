// Docs that can rot are tests (R-19): .env.example against the env schema, the README quick start against the real scripts and
// files, the compose seed service against the seed script, and the root `npm run` scripts against what they run.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { VARS } = require('../src/config/envSchema');
const ROOT = path.resolve(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const pkg = (dir) => JSON.parse(read(path.join(dir, 'package.json')));

describe('.env.example and the env schema agree', () => {
  const text = read('backend/.env.example');
  const documented = [...text.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]);
  const declared = new Set(VARS.map((v) => v.name));

  it('documents no variable the schema does not declare', () => {
    expect(documented.filter((k) => !declared.has(k))).toEqual([]);
  });
  it('documents every variable the schema requires (always, or in production)', () => {
    const missing = VARS.filter((v) => (v.required || v.prod) && !documented.includes(v.name)).map((v) => v.name);
    expect(missing).toEqual([]);
  });
});

describe('README quick start matches the repository', () => {
  const readme = read('readme.md');
  const start = readme.indexOf('## Getting Started');
  const end = readme.indexOf('## Environment Variables');
  const blocks = [...readme.slice(start, end).matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);

  it('has fenced commands to check', () => {
    expect(blocks.length).toBeGreaterThan(0);
  });
  it('every `npm run X` names a script that exists in the directory the block cd-ed into', () => {
    const problems = [];
    for (const block of blocks) {
      let dir = '.';
      for (const line of block.split('\n')) {
        const cd = /^cd (\S+)/.exec(line.trim());
        if (cd) dir = cd[1];
        const run = /npm run ([\w:-]+)/.exec(line);
        if (run && !pkg(dir).scripts[run[1]]) problems.push(`${dir}: npm run ${run[1]}`);
        const cp = /^cp (\S+) (\S+)/.exec(line.trim());
        if (cp && !fs.existsSync(path.join(ROOT, dir, cp[1]))) problems.push(`${dir}: cp source ${cp[1]} does not exist`);
      }
    }
    expect(problems).toEqual([]);
  });
  it('the compose services the README names exist', () => {
    const compose = read('docker-compose.yml');
    for (const name of ['mongo', 'redis', 'api', 'worker', 'web', 'seed']) expect(compose).toMatch(new RegExp(`^  ${name}:`, 'm'));
  });
});

describe('one-command dev stack', () => {
  it('the compose seed service runs a script that exists and is mounted read-only', () => {
    const compose = read('docker-compose.yml');
    expect(compose).toContain('./backend/scripts/seed-dev.js:/app/seed-dev.js:ro');
    expect(fs.existsSync(path.join(ROOT, 'backend/scripts/seed-dev.js'))).toBe(true);
  });
  it('root scripts point at files that exist', () => {
    const scripts = pkg('.').scripts;
    for (const name of ['verify', 'verify:quick', 'seed']) {
      const file = /node (\S+)/.exec(scripts[name])[1];
      expect(fs.existsSync(path.join(ROOT, file)), `${name} -> ${file}`).toBe(true);
    }
    expect(scripts['dev:stack']).toContain('--profile seed');
  });
  it('the seed accounts are synthetic (example.invalid-style domains only)', () => {
    const { ACCOUNTS, JOBS } = require('../scripts/seed-dev');
    for (const a of ACCOUNTS) expect(a.email).toMatch(/@demo\.example$/);
    expect(JOBS.length).toBeGreaterThanOrEqual(3);
  });
});
