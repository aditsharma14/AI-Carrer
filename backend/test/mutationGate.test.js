import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Phase 6: the mutation gate breaks the build below 90, overall and for every security-relevant file. The scores that justify it are in
// docs/evidence/mutation/run-50532484281-scores.txt (every unit file between 96.30 and 100) and backend/mutation-thresholds.json (claims).
const read = (f) =>
  JSON.parse(fs.readFileSync(path.resolve(__dirname, "..", f), "utf8"));

describe("mutation gate", () => {
  it("Stryker breaks below 90 overall", () => {
    expect(read("stryker.config.json").thresholds.break).toBeGreaterThanOrEqual(
      90,
    );
  });
  it("every per-file floor is at least 90", () => {
    const t = read("mutation-thresholds.json");
    for (const group of ["unit", "claims"]) {
      for (const [file, floor] of Object.entries(t[group]))
        expect(floor, `${group} ${file}`).toBeGreaterThanOrEqual(90);
    }
  });
  it("every file Stryker mutates has a floor", () => {
    const t = read("mutation-thresholds.json");
    for (const f of read("stryker.config.json").mutate)
      expect(t.unit[f], f).toBeDefined();
  });
  // Stryker's default `disableTypeChecks` puts `// @ts-nocheck` on the first line of EVERY src/ and test/ file in the sandbox (not just the
  // mutated ones), so a 300-line file became 301 and the size gate failed the initial run (runs 50766102059, 51017939490, 51040344734).
  // This project has no TypeScript in the mutation run, so nothing needs the comment.
  it("neither Stryker config rewrites files it does not mutate (disableTypeChecks off)", () => {
    expect(read("stryker.config.json").disableTypeChecks).toBe(false);
    expect(read("stryker.integration.config.json").disableTypeChecks).toBe(false);
  });
});
