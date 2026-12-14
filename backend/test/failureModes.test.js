// R-21: docs/FAILURE_MODES.md is a checked matrix: every cell is an existing test/script or a gap with a row in the debt register.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const doc = read('docs/FAILURE_MODES.md');
const debt = read('docs/TECHNICAL_DEBT.md');
const rows = doc.split('\n').filter((l) => /^\| (MongoDB|Redis|Queue|AI service|LLM provider|Embedding provider|SMTP)/.test(l));

describe('failure modes matrix', () => {
  it('covers seven dependencies with down, slow and wrong filled in', () => {
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      const cells = row.split('|').slice(1, -1).map((c) => c.trim());
      expect(cells, row).toHaveLength(4);
      cells.forEach((c) => expect(c.length, row).toBeGreaterThan(0));
      cells.slice(1).forEach((c) => expect(/`[^`]+`|GAP OBS-F\d+/.test(c), `${cells[0]}: ${c}`).toBe(true));
    }
  });
  it('every cited test or script exists', () => {
    const cited = [...doc.matchAll(/`(backend\/[\w./-]+)`/g)].map((m) => m[1]);
    expect(cited.length).toBeGreaterThan(10);
    expect(cited.filter((f) => !fs.existsSync(path.join(ROOT, f)))).toEqual([]);
  });
  it('every gap has a row in the technical debt register', () => {
    const gaps = [...new Set([...doc.matchAll(/GAP (OBS-F\d+)/g)].map((m) => m[1]))];
    expect(gaps.length).toBeGreaterThan(0);
    for (const id of gaps) expect(debt, id).toContain(`${id}:`);
  });
});
