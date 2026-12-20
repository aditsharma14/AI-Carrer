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
});
