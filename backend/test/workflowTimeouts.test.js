import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// A CI job with no timeout-minutes can hang for GitHub's default of 6 hours and block every later run on main (one did: an emulated arm64
// image build sat 4.5 hours inside `npm run build`). Every job in every workflow must say how long it may take.
const dir = path.resolve(__dirname, "../../.github/workflows");

function jobs(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  const found = [];
  let current = null;
  for (const l of lines.slice(start + 1)) {
    const m = l.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (m) {
      current = { name: m[1], runsOn: false, timeout: null };
      found.push(current);
    } else if (current) {
      if (/^ {4}runs-on:/.test(l)) current.runsOn = true;
      const t = l.match(/^ {4}timeout-minutes:\s*(\d+)\s*$/);
      if (t) current.timeout = Number(t[1]);
    }
  }
  return found.filter((j) => j.runsOn);
}

describe("workflow job timeouts", () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".yml"));
  it("finds the workflows", () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });
  for (const f of files) {
    it(`${f}: every job has a timeout of 1 to 60 minutes`, () => {
      const list = jobs(fs.readFileSync(path.join(dir, f), "utf8"));
      expect(list.length).toBeGreaterThan(0);
      for (const j of list) {
        expect(j.timeout, `${f} job ${j.name}`).not.toBeNull();
        expect(j.timeout, `${f} job ${j.name}`).toBeGreaterThanOrEqual(1);
        expect(j.timeout, `${f} job ${j.name}`).toBeLessThanOrEqual(60);
      }
    });
  }
  it("the emulated arm64 image builds have a step timeout", () => {
    const ci = fs.readFileSync(path.join(dir, "ci.yml"), "utf8");
    const steps = ci
      .split(/\r?\n {6}- /)
      .filter((s) => /platforms: linux\/arm64/.test(s));
    expect(steps.length).toBe(2);
    for (const s of steps) expect(s).toMatch(/timeout-minutes: \d+/);
  });
});
