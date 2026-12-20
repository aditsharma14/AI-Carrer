#!/usr/bin/env node
// Merges the coverage of the unit run and the integration run (both written by vitest as istanbul-format coverage-final.json) and gates the
// union: a line the integration tests run but the unit tests do not still counts as covered.
//   node scripts/merge-coverage.js coverage-unit/coverage-final.json coverage-integration/coverage-final.json [--check] [--write out.json]
// Thresholds are in backend/coverage-thresholds.json and only go up. Lines are counted the way istanbul does: a line is covered if a
// statement that starts on it ran.
const fs = require("node:fs");
const path = require("node:path");

function merge(a, b) {
  const out = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[key];
    const y = b[key];
    if (!x || !y) {
      out[key] = JSON.parse(JSON.stringify(x || y));
      continue;
    }
    const same =
      Object.keys(x.statementMap).length ===
        Object.keys(y.statementMap).length &&
      Object.keys(x.fnMap).length === Object.keys(y.fnMap).length &&
      Object.keys(x.branchMap).length === Object.keys(y.branchMap).length;
    if (!same)
      throw new Error(
        `${key}: the two runs saw different code (statement, function or branch counts differ); run both on the same checkout`,
      );
    const m = JSON.parse(JSON.stringify(x));
    for (const id of Object.keys(m.s)) m.s[id] += y.s[id] || 0;
    for (const id of Object.keys(m.f)) m.f[id] += y.f[id] || 0;
    for (const id of Object.keys(m.b))
      m.b[id] = m.b[id].map((n, i) => n + ((y.b[id] || [])[i] || 0));
    out[key] = m;
  }
  return out;
}

const pct = (covered, total) =>
  total === 0 ? 100 : Math.round((covered / total) * 10000) / 100;

function totals(cov) {
  const t = {
    statements: [0, 0],
    branches: [0, 0],
    functions: [0, 0],
    lines: [0, 0],
  };
  for (const file of Object.values(cov)) {
    for (const [id, n] of Object.entries(file.s)) {
      t.statements[1]++;
      if (n > 0) t.statements[0]++;
      void id;
    }
    for (const n of Object.values(file.f)) {
      t.functions[1]++;
      if (n > 0) t.functions[0]++;
    }
    for (const counts of Object.values(file.b)) {
      for (const n of counts) {
        t.branches[1]++;
        if (n > 0) t.branches[0]++;
      }
    }
    const lines = new Map();
    for (const [id, n] of Object.entries(file.s)) {
      const line = file.statementMap[id].start.line;
      lines.set(line, Math.max(lines.get(line) || 0, n));
    }
    for (const n of lines.values()) {
      t.lines[1]++;
      if (n > 0) t.lines[0]++;
    }
  }
  return Object.fromEntries(
    Object.entries(t).map(([k, [c, n]]) => [
      k,
      { covered: c, total: n, pct: pct(c, n) },
    ]),
  );
}

function check(t, thresholds) {
  return Object.entries(thresholds)
    .filter(([k, min]) => t[k].pct < min)
    .map(([k, min]) => `${k} ${t[k].pct}% is below the gate ${min}%`);
}

module.exports = { merge, totals, check };

if (require.main === module) {
  const args = process.argv.slice(2);
  const files = args.filter(
    (a) =>
      a.endsWith(".json") && !args[args.indexOf(a) - 1]?.startsWith("--write"),
  );
  const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
  const norm = (cov) =>
    Object.fromEntries(
      Object.entries(cov).map(([k, v]) => [
        path.relative(path.resolve(__dirname, ".."), k).replace(/\\/g, "/"),
        v,
      ]),
    );
  const merged = files.map(read).map(norm).reduce(merge);
  const t = totals(merged);
  for (const f of files)
    console.log(
      `${f}: statements ${totals(norm(read(f))).statements.pct}%, branches ${totals(norm(read(f))).branches.pct}%`,
    );
  console.log(
    `merged: statements ${t.statements.pct}% (${t.statements.covered}/${t.statements.total}), branches ${t.branches.pct}% (${t.branches.covered}/${t.branches.total}), functions ${t.functions.pct}% (${t.functions.covered}/${t.functions.total}), lines ${t.lines.pct}% (${t.lines.covered}/${t.lines.total})`,
  );
  const w = args.indexOf("--write");
  if (w >= 0)
    fs.writeFileSync(args[w + 1], `${JSON.stringify({ total: t }, null, 2)}\n`);
  if (args.includes("--check")) {
    const thresholds = read(
      path.join(__dirname, "..", "coverage-thresholds.json"),
    );
    const problems = check(t, thresholds);
    if (problems.length) {
      console.error(problems.join("\n"));
      process.exit(1);
    }
    console.log("coverage gate passed");
  }
}
