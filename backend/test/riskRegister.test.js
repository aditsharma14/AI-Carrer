import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// The register states each risk's score and status in up to three places (heat map, closure plan, register table). They disagreed once:
// R-01 was Mitigated in the register, "Open" in the closure plan and 25 Critical on the heat map. This keeps them in step.
const text = fs.readFileSync(path.resolve(__dirname, '../../docs/RISK_REGISTER.md'), 'utf8');
const lines = text.split(/\r?\n/);

const cells = (l) => l.split('|').slice(1, -1).map((c) => c.trim());
const idOf = (c) => (c.match(/R-\d+/) || [])[0];
const word = (status) => {
  const t = status.replace(/\*/g, '').trim().toLowerCase();
  for (const w of ['closed', 'open', 'mitigating', 'mitigated', 'accepted', 'superseded']) if (t.startsWith(w)) return w === 'mitigated' ? 'mitigating' : w;
  return t.split(/\W/)[0];
};

function section(title) {
  const from = lines.findIndex((l) => l.startsWith(title));
  const rows = [];
  for (const l of lines.slice(from + 1)) {
    if (l.startsWith('## ')) break;
    if (/^\| (\*\*)?R-\d+/.test(l)) rows.push(cells(l));
  }
  return rows;
}

const register = new Map();
for (const r of section('## Register')) register.set(idOf(r[0]), { L: Number(r[2]), I: Number(r[3]), score: r[4], status: r[r.length - 1] });
// the register has sub-headings (###), so section() stops at "## Risks accepted"; collect all rows with 9 cells under it
{
  const from = lines.findIndex((l) => l.startsWith('## Register'));
  const to = lines.findIndex((l, i) => i > from && l.startsWith('## Risks accepted'));
  for (const l of lines.slice(from, to)) if (/^\| (\*\*)?R-\d+/.test(l)) { const r = cells(l); register.set(idOf(r[0]), { L: Number(r[2]), I: Number(r[3]), score: r[4], status: r[r.length - 1] }); }
}

describe('docs/RISK_REGISTER.md agrees with itself', () => {
  it('reads the register', () => {
    expect(register.size).toBeGreaterThanOrEqual(37);
  });

  it('score cell equals L x I', () => {
    for (const [id, r] of register) expect(Number((r.score.match(/(\d+)\s*(Low|Medium|High|Critical)/) || [])[1]), `${id} score`).toBe(r.L * r.I);
  });

  it('heat map places every risk at its own L and I', () => {
    const from = lines.findIndex((l) => l.startsWith('## Heat map'));
    const placed = new Map();
    for (const l of lines.slice(from, from + 14)) {
      const m = l.match(/^\| \*\*L=(\d)\*\* \|(.*)\|\s*$/);
      if (!m) continue;
      const cols = m[2].split('|').map((c) => c.trim());
      cols.forEach((c, i) => { for (const id of c.match(/R-\d+/g) || []) placed.set(id, { L: Number(m[1]), I: i + 1 }); });
    }
    for (const [id, r] of register) expect(placed.get(id), `${id} on the heat map`).toEqual({ L: r.L, I: r.I });
    expect([...placed.keys()].sort()).toEqual([...register.keys()].sort());
  });

  it('closure plan lists every risk scoring 15 or more, with the same status word as the register', () => {
    const plan = section('## Closure plan');
    const listed = new Map(plan.map((r) => [idOf(r[0]), r]));
    for (const [id, r] of register) if (r.L * r.I >= 15 || listed.has(id)) {
      const row = listed.get(id);
      if (r.L * r.I >= 15) expect(row, `${id} (score ${r.L * r.I}) in the closure plan`).toBeDefined();
      if (row) expect(word(row[row.length - 1]), `${id} status in the closure plan vs the register`).toBe(word(r.status));
    }
    // a closure plan row for a risk that is not closed needs its evidence column; a closed one needs a link in the register row
    for (const [id, r] of register) if (word(r.status) === 'closed') expect(r.status, `${id} closed needs a linked run or test`).toMatch(/https:\/\/github\.com\/[^ )]+\/actions\/runs\/\d+|\.test\.js/);
  });
});
