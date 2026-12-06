import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { audit, markdown } = require('../eval/masking-audit');
const { cases } = require('../eval/lib/maskingAdversarial');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The recall audit (docs/MASKING_AUDIT.md) is computed, not typed: these tests keep the committed report equal to a fresh run,
// and keep the set at least as large and as varied as the owner asked for. They do NOT assert a minimum recall: the audit exists to
// show what the heuristic misses, and a threshold here would only hide a regression behind a number someone chose.
describe('masking audit on the synthetic adversarial set (R-37)', () => {
  const report = audit();

  it('has at least 100 name headers in varied formats, and decoys, graduation-year formats and years to keep', () => {
    expect(report.headersWithAName).toBeGreaterThanOrEqual(100);
    const categories = new Set(cases.filter((c) => c.kind === 'name').map((c) => c.category));
    expect(categories.size).toBeGreaterThanOrEqual(10);
    for (const kind of ['decoy', 'year', 'keep']) expect(report.totals[kind].n).toBeGreaterThan(10);
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length); // ids are unique
  });

  it('is deterministic: two runs give the same report', () => {
    expect(audit()).toEqual(report);
  });

  it('the committed JSON and markdown are what a fresh run produces (re-run: node eval/masking-audit.js --write)', () => {
    const json = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'measurements', 'masking-audit.json'), 'utf8'));
    expect(json).toEqual(JSON.parse(JSON.stringify(report)));
    expect(fs.readFileSync(path.join(ROOT, 'docs', 'MASKING_AUDIT.md'), 'utf8').replace(/\r\n/g, '\n')).toBe(markdown(report));
  });

  it('contains no real-looking secrets or contact data: every e-mail address in the set is on an example domain', () => {
    const emails = cases.flatMap((c) => c.text.match(/[\w.+-]+@[\w.-]+/g) || []);
    expect(emails.length).toBeGreaterThan(0);
    for (const e of emails) expect(e).toMatch(/@example\.com$/);
  });
});
