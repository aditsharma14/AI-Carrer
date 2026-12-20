import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { merge, totals, check } = require("../scripts/merge-coverage.js");

// Two runs of the same file (unit tests, integration tests) each cover part of it; the merged report covers the union.
const loc = (line) => ({
  start: { line, column: 0 },
  end: { line, column: 5 },
});
const file = (s, f, b) => ({
  path: "src/a.js",
  statementMap: { 0: loc(1), 1: loc(2), 2: loc(3) },
  fnMap: {
    0: { name: "x", decl: loc(1), loc: loc(1) },
    1: { name: "y", decl: loc(3), loc: loc(3) },
  },
  branchMap: { 0: { type: "if", loc: loc(2), locations: [loc(2), loc(2)] } },
  s,
  f,
  b,
});

describe("merge-coverage", () => {
  const unit = {
    "src/a.js": file({ 0: 1, 1: 0, 2: 0 }, { 0: 1, 1: 0 }, { 0: [1, 0] }),
  };
  const integration = {
    "src/a.js": file({ 0: 0, 1: 4, 2: 0 }, { 0: 0, 1: 0 }, { 0: [0, 2] }),
  };

  it("adds the counters of the same file", () => {
    const m = merge(unit, integration);
    expect(m["src/a.js"].s).toEqual({ 0: 1, 1: 4, 2: 0 });
    expect(m["src/a.js"].b).toEqual({ 0: [1, 2] });
  });
  it("keeps a file only one run loaded", () => {
    const m = merge(unit, {
      "src/b.js": {
        ...file({ 0: 1, 1: 1, 2: 1 }, { 0: 1, 1: 1 }, { 0: [1, 1] }),
        path: "src/b.js",
      },
    });
    expect(Object.keys(m).sort()).toEqual(["src/a.js", "src/b.js"]);
  });
  it("refuses to merge when the two runs saw different code", () => {
    const other = {
      "src/a.js": {
        ...file({ 0: 1, 1: 0 }, { 0: 1, 1: 0 }, { 0: [1, 0] }),
        statementMap: { 0: loc(1), 1: loc(2) },
      },
    };
    expect(() => merge(unit, other)).toThrow(/different/);
  });
  it("computes percentages from the merged counters", () => {
    const t = totals(merge(unit, integration));
    expect(t.statements).toEqual({ covered: 2, total: 3, pct: 66.67 });
    expect(t.functions).toEqual({ covered: 1, total: 2, pct: 50 });
    expect(t.branches).toEqual({ covered: 2, total: 2, pct: 100 });
    expect(t.lines).toEqual({ covered: 2, total: 3, pct: 66.67 });
  });
  it("fails below a threshold and passes at it", () => {
    const t = totals(merge(unit, integration));
    expect(
      check(t, { statements: 66, branches: 100, functions: 50, lines: 66 }),
    ).toEqual([]);
    expect(
      check(t, { statements: 67, branches: 100, functions: 50, lines: 66 }),
    ).toHaveLength(1);
  });
});
