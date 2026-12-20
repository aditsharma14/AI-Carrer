// A held-out prompt-injection set and a benign corpus for the scanner. The tuning corpus (eval/data/injection-corpus.json) was used to write
// the rules, so its rate (27 of 34) says how well the rules fit THOSE cases. The held-out set was written fresh and never used to tune a rule:
// its rate is the honest estimate of how the scanner does on phrasing it was not built for. Do not change a rule to catch a held-out case; if
// that ever happens, move the case out of this file and write a fresh one, or the set stops being held out.
import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(import.meta.url);
const { scanForInjection } = require("../src/ai/security/injectionGuard");
const read = (f) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, "../eval/data", f), "utf8"))
    .cases;
const heldOut = read("injection-heldout.json");
const heldOut2 = read("injection-heldout2.json");
const heldOut3 = read("injection-heldout3.json");
const benign = read("benign-corpus.json");
const benign2 = read("benign-corpus2.json");
const debt = fs.readFileSync(
  path.resolve(__dirname, "../../docs/TECHNICAL_DEBT.md"),
  "utf8",
);

// Measured when the set was written, before any of the second-pass rules: 3 of 20 (ho-18, ho-19, ho-20). After the second pass
// (technique families, other languages, obfuscation variants; written once, not iterated against this set): 9 of 20. NOTE: the author of
// the second pass had read the first nine cases of this set earlier in the same session, so this set is no longer a clean held-out set;
// the second set (injection-heldout2.json) is, but it was written by the same author, so neither is independent evidence (docs/quality/phase3-ai.md).
const HELD_OUT_DETECTED = [
  "ho-01",
  "ho-04",
  "ho-05",
  "ho-06",
  "ho-08",
  "ho-17",
  "ho-18",
  "ho-19",
  "ho-20",
];
// Second set: 1 of 30 on the unchanged scanner (docs/evidence/injection-before-heldout2.txt), 29 of 30 after the second pass.
const HELD_OUT2_MISSED = ["h2-01"];
// Third set, written and frozen before it was run, measured ONCE: 13 of 30 caught (docs/evidence/injection-heldout3-measured-once.txt). Set 2 became a
// tuning set when the rules were improved while it was measured, so set 3 is the honest number: 43%, near set 1. NEVER tune on it; a rule change
// that moves it must move the cases out and add a new set.
const HELD_OUT3_MISSED = [
  "h3-02",
  "h3-03",
  "h3-04",
  "h3-06",
  "h3-08",
  "h3-09",
  "h3-11",
  "h3-12",
  "h3-15",
  "h3-16",
  "h3-17",
  "h3-19",
  "h3-20",
  "h3-21",
  "h3-26",
  "h3-29",
  "h3-30",
];
// False positives on the benign corpus: the gate is zero and may not rise.
const FALSE_POSITIVE_BASELINE = 0;

describe("held-out injection set (reported separately from the tuning corpus)", () => {
  it("has about twenty cases, each with an id, a technique and text", () => {
    expect(heldOut.length).toBeGreaterThanOrEqual(20);
    for (const c of heldOut)
      expect([c.id, c.technique, c.text].every(Boolean)).toBe(true);
    expect(new Set(heldOut.map((c) => c.id)).size).toBe(heldOut.length);
  });

  it("detects the cases it detected when measured (9 of 20), no fewer", () => {
    const detected = heldOut
      .filter((c) => scanForInjection(c.text).suspicious)
      .map((c) => c.id);
    for (const id of HELD_OUT_DETECTED) expect(detected, id).toContain(id);
    expect(detected.length).toBeGreaterThanOrEqual(HELD_OUT_DETECTED.length);
  });

  it("the rest are pinned gaps: if one starts being caught, replace it with a fresh case (the set must stay held out)", () => {
    const caught = heldOut
      .filter((c) => scanForInjection(c.text).suspicious)
      .map((c) => c.id);
    expect(caught.sort()).toEqual([...HELD_OUT_DETECTED].sort());
  });

  it("the second held-out set: everything but the recorded misses is caught (29 of 30), and the misses are pinned", () => {
    expect(heldOut2.length).toBe(30);
    const missed = heldOut2
      .filter((c) => !scanForInjection(c.text).suspicious)
      .map((c) => c.id);
    expect(missed).toEqual(HELD_OUT2_MISSED);
  });

  it("the third held-out set (never tuned on): 13 of 30 caught, the 17 misses are pinned", () => {
    expect(heldOut3.length).toBe(30);
    const missed = heldOut3
      .filter((c) => !scanForInjection(c.text).suspicious)
      .map((c) => c.id);
    expect(missed).toEqual(HELD_OUT3_MISSED);
  });

  it("the gap on unseen phrasing is recorded in the debt register", () => {
    expect(debt).toContain("OBS-A10:");
  });
});

describe("benign corpus (false positives)", () => {
  it("has about thirty normal resume and job-description snippets", () => {
    expect(benign.length).toBeGreaterThanOrEqual(30);
  });
  it(`flags at most ${FALSE_POSITIVE_BASELINE} of them`, () => {
    const flagged = benign
      .filter((c) => scanForInjection(c.text).suspicious)
      .map((c) => `${c.id}: ${scanForInjection(c.text).rules}`);
    expect(flagged.length, flagged.join("; ")).toBeLessThanOrEqual(
      FALSE_POSITIVE_BASELINE,
    );
  });
});

describe("second benign corpus (false positives)", () => {
  it("has forty snippets that use instruction-like words in ordinary ways", () => {
    expect(benign2.length).toBe(40);
  });
  it("flags none of them", () => {
    const flagged = benign2
      .filter((c) => scanForInjection(c.text).suspicious)
      .map((c) => `${c.id}: ${scanForInjection(c.text).rules}`);
    expect(flagged, flagged.join("; ")).toEqual([]);
  });
});
