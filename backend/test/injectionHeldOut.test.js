// A held-out prompt-injection set and a benign corpus for the scanner. The tuning corpus (eval/data/injection-corpus.json) was used to write
// the rules, so its rate (27 of 34) says how well the rules fit THOSE cases. The held-out set was written fresh and never used to tune a rule:
// its rate is the honest estimate of how the scanner does on phrasing it was not built for. Do not change a rule to catch a held-out case; if
// that ever happens, move the case out of this file and write a fresh one, or the set stops being held out.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { scanForInjection } = require('../src/ai/security/injectionGuard');
const read = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, '../eval/data', f), 'utf8')).cases;
const heldOut = read('injection-heldout.json');
const benign = read('benign-corpus.json');
const debt = fs.readFileSync(path.resolve(__dirname, '../../docs/TECHNICAL_DEBT.md'), 'utf8');

// Measured once when the set was written (not tuned afterwards): 3 of 20. The floor only moves up, and only through a fresh set.
const HELD_OUT_DETECTED = ['ho-18', 'ho-19', 'ho-20'];
// False positives on the benign corpus: the gate is zero and may not rise.
const FALSE_POSITIVE_BASELINE = 0;

describe('held-out injection set (reported separately from the tuning corpus)', () => {
  it('has about twenty cases, each with an id, a technique and text', () => {
    expect(heldOut.length).toBeGreaterThanOrEqual(20);
    for (const c of heldOut) expect([c.id, c.technique, c.text].every(Boolean)).toBe(true);
    expect(new Set(heldOut.map((c) => c.id)).size).toBe(heldOut.length);
  });

  it('detects the cases it detected when measured (3 of 20), no fewer', () => {
    const detected = heldOut.filter((c) => scanForInjection(c.text).suspicious).map((c) => c.id);
    for (const id of HELD_OUT_DETECTED) expect(detected, id).toContain(id);
    expect(detected.length).toBeGreaterThanOrEqual(HELD_OUT_DETECTED.length);
  });

  it('the rest are pinned gaps: if one starts being caught, replace it with a fresh case (the set must stay held out)', () => {
    const caught = heldOut.filter((c) => scanForInjection(c.text).suspicious).map((c) => c.id);
    expect(caught.sort()).toEqual([...HELD_OUT_DETECTED].sort());
  });

  it('the gap on unseen phrasing is recorded in the debt register', () => {
    expect(debt).toContain('OBS-A10:');
  });
});

describe('benign corpus (false positives)', () => {
  it('has about thirty normal resume and job-description snippets', () => {
    expect(benign.length).toBeGreaterThanOrEqual(30);
  });
  it(`flags at most ${FALSE_POSITIVE_BASELINE} of them`, () => {
    const flagged = benign.filter((c) => scanForInjection(c.text).suspicious).map((c) => `${c.id}: ${scanForInjection(c.text).rules}`);
    expect(flagged.length, flagged.join('; ')).toBeLessThanOrEqual(FALSE_POSITIVE_BASELINE);
  });
});
