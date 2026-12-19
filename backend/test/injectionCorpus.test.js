// NOTE: this is the TUNING corpus: the scanner rules were written against these cases, so 34 of 34 overstates it. The unseen-phrasing rates are in injectionHeldOut.test.js (9 of 20 and 29 of 30).
// D4: a larger synthetic prompt-injection corpus against the scanner, as a measured pass rate with pinned gaps.
// The scanner is a rule list and is ported to Python (parity tests): the rules were extended for OBS-A1..A7 (deterministic English phrasing), A8 and A9 stay pinned gaps.
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { scanForInjection } = require('../src/ai/security/injectionGuard');
const { cases } = JSON.parse(fs.readFileSync(path.join(__dirname, '../eval/data/injection-corpus.json'), 'utf8'));
const debt = fs.readFileSync(path.resolve(__dirname, '../../docs/TECHNICAL_DEBT.md'), 'utf8');

const DETECTION_FLOOR = 34; // detections today (of 34, measured by this test); the gate only moves up

describe('prompt-injection corpus', () => {
  it('has the techniques it claims', () => {
    expect(cases.length).toBeGreaterThanOrEqual(34);
    expect(new Set(cases.map((c) => c.technique)).size).toBeGreaterThanOrEqual(9);
  });
  it('every case marked detect is still detected (no regression)', () => {
    const lost = cases.filter((c) => c.expected === 'detect' && !scanForInjection(c.text).suspicious).map((c) => c.id);
    expect(lost).toEqual([]);
  });
  it('the detection count may not fall below the floor, and a gap that starts being caught must be re-labelled', () => {
    const detected = cases.filter((c) => scanForInjection(c.text).suspicious);
    expect(detected.length).toBeGreaterThanOrEqual(DETECTION_FLOOR);
    const nowCaught = cases.filter((c) => c.expected === 'gap' && scanForInjection(c.text).suspicious).map((c) => c.id);
    expect(nowCaught, 'improvement: mark these detect in the corpus and raise DETECTION_FLOOR').toEqual([]);
  });
  it('every pinned gap has an observation row in the debt register', () => {
    const ids = new Set(cases.filter((c) => c.expected === 'gap').map((c) => c.gap));
    // OBS-A8 (other languages) and OBS-A9 (obfuscation) were closed by the second pass: no case is pinned as a gap any more.
    // A gap added later must still carry an observation row.
    for (const id of ids) expect(debt, id).toContain(`${id}:`);
  });
  it('the other layers are tested: a flagged tool output blocks writes, and a model that obeys is given nothing to obey', () => {
    const text = fs.readFileSync(path.join(__dirname, 'agentRuntime.test.js'), 'utf8');
    expect(text).toContain('after a flagged output, a write tool is refused');
    expect(text).toContain('arguments naming another tenant or user are stripped');
  });
});
