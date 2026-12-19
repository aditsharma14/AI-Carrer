// E3: the README may not state a number that docs/EVIDENCE.md does not hold, and the rows marked "live" are recomputed here.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const evidence = read('docs/EVIDENCE.md');
const readme = read('readme.md');

const rows = evidence.split('\n').filter((l) => /^\| E-\d+ /.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
const row = (id) => rows.find((r) => r[0] === id);

describe('the evidence table', () => {
  it('every row has a claim, a number, a script, a CI run or "local", and a NOT measured entry', () => {
    expect(rows.length).toBeGreaterThanOrEqual(11);
    for (const r of rows) {
      expect(r).toHaveLength(6);
      r.forEach((c) => expect(c.length, r[0]).toBeGreaterThan(0));
      expect(r[4]).toMatch(/^(local|n\/a|\[\d+\]\(https:\/\/github\.com\/aditsharma14\/AI-Carrer\/actions\/runs\/\d+\)[^|]*)$/);
    }
  });
  it('every script it names exists', () => {
    for (const r of rows) {
      for (const m of r[3].matchAll(/`([^`]+)`/g)) {
        const file = m[1].split(' ').find((t) => /\.(js|yml|mjs)$/.test(t));
        if (file) expect(fs.existsSync(path.join(ROOT, file.replace(/^cd backend && /, 'backend/'))) || fs.existsSync(path.join(ROOT, 'backend', file)), `${r[0]}: ${file}`).toBe(true);
      }
    }
  });
});

describe('live rows match the repository', () => {
  it('E-1: the number of ADRs', () => {
    const n = fs.readdirSync(path.join(ROOT, 'docs/adr')).filter((f) => /^\d{4}-.*\.md$/.test(f)).length;
    expect(row('E-1')[2]).toContain(`**${n}**`);
  });
  it('E-7 and E-8: routes, and routes named by a test', () => {
    const base = require('../route-coverage-baseline.json');
    expect(row('E-7')[2]).toContain(`**${base.routes}**`);
    expect(row('E-8')[2]).toContain(`**${base.routes - base.uncovered}** of ${base.routes}`);
  });
  it('E-6: files with zero type errors', () => {
    const b = require('../typecheck-baseline.json');
    expect(row('E-6')[2]).toContain(`${b.total}`);
  });
  it('E-9: capabilities', () => {
    const text = fs.readFileSync(path.join(ROOT, 'backend/src/ai/serviceClient.js'), 'utf8');
    const n = [...text.matchAll(/^\s*'([a-z]+\.[A-Za-z]+)': \{ path:/gm)].length;
    expect(row('E-9')[2]).toContain(`**${n}**`);
  });
  it('E-10: the injection corpus', () => {
    const { cases } = JSON.parse(fs.readFileSync(path.join(ROOT, 'backend/eval/data/injection-corpus.json'), 'utf8'));
    const detected = cases.filter((c) => c.expected === 'detect').length;
    expect(row('E-10')[2]).toContain(`**${detected}** of **${cases.length}**`);
  });
});

describe('the back-filled ADRs (0016 to 0025) point at things that exist', () => {
  const adrs = fs.readdirSync(path.join(ROOT, 'docs/adr')).filter((f) => /^00(1[6-9]|2[0-5])-.*\.md$/.test(f));
  it('there are ten, each with commit, tests and a CI run link, and every test file it names exists', () => {
    expect(adrs).toHaveLength(10);
    for (const f of adrs) {
      const text = read(`docs/adr/${f}`);
      expect(text, f).toMatch(/- Commit: `[0-9a-f]{7}/);
      expect(text, f).toMatch(/- CI run: \[\d+\]\(https:\/\/github\.com\/aditsharma14\/AI-Carrer\/actions\/runs\/\d+\)/);
      for (const m of text.matchAll(/`(backend\/[\w./-]+)`/g)) expect(fs.existsSync(path.join(ROOT, m[1])), `${f}: ${m[1]}`).toBe(true);
    }
  });
});

describe('the README states no number without a row', () => {
  // Version numbers, ports and HTTP status codes are names of things, not claims.
  const NOT_CLAIMS = /(Express|React|Tailwind CSS|Vite|Node\.js|llama|ES)\s*[0-9][0-9.]*|localhost:\d+|:\d{4,5}\b|v\d+|\bnode 2\d\b|llama3\.1|\d+\.\d+\.\d+|\b[2-5]\d\d\b/gi;
  it('every line with a number that is not a name or a code span links to docs/EVIDENCE.md', () => {
    let inFence = false;
    const offenders = [];
    readme.split('\n').forEach((line, i) => {
      if (line.trim().startsWith('```')) { inFence = !inFence; return; }
      if (inFence || /^#/.test(line)) return;
      const text = line.replace(/`[^`]*`/g, '').replace(/\]\([^)]*\)/g, ']').replace(NOT_CLAIMS, '');
      const nums = text.match(/\b\d+(?:\.\d+)?\b/g);
      if (nums && !/EVIDENCE\.md#/.test(line)) offenders.push(`line ${i + 1}: ${line.slice(0, 90)}`);
    });
    expect(offenders).toEqual([]);
  });
  it('the README links to the evidence table', () => {
    expect(readme).toContain('docs/EVIDENCE.md');
  });
});
