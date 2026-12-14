// R-18. `npm audit` as a ratchet over the WHOLE dependency tree (dev included; the existing CI steps gate production at "high").
//   node ops/security/audit-ratchet.js           compare with audit-baseline.json
//   node ops/security/audit-ratchet.js --write   rewrite the baseline from the current run
// Gate: the number of HIGH and CRITICAL advisories per package may not exceed the baseline. Moderate and low are reported and
// recorded, not gated (a new moderate advisory published tomorrow must not turn main red). Needs the network (the npm registry).
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const BASELINE = path.join(__dirname, 'audit-baseline.json');
const PACKAGES = ['backend', 'frontend'];
const GATED = ['high', 'critical'];

function counts(json) {
  const v = (json && json.metadata && json.metadata.vulnerabilities) || {};
  return { info: v.info || 0, low: v.low || 0, moderate: v.moderate || 0, high: v.high || 0, critical: v.critical || 0 };
}

function compare(current, baseline) {
  const worse = [];
  for (const pkg of Object.keys(current)) {
    for (const sev of GATED) {
      const was = (baseline[pkg] && baseline[pkg][sev]) || 0;
      if (current[pkg][sev] > was) worse.push(`${pkg}: ${current[pkg][sev]} ${sev} advisories, baseline ${was}`);
    }
  }
  return worse;
}

function audit(dir) {
  const r = spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['audit', '--json'], { cwd: path.resolve(__dirname, '../..', dir), encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 });
  try { return JSON.parse(r.stdout); } catch { throw new Error(`npm audit in ${dir} gave no JSON (registry unreachable?): ${(r.stderr || '').slice(0, 200)}`); }
}

module.exports = { counts, compare };

if (require.main === module) {
  const current = Object.fromEntries(PACKAGES.map((p) => [p, counts(audit(p))]));
  console.log(JSON.stringify(current));
  if (process.argv.includes('--write')) {
    fs.writeFileSync(BASELINE, `${JSON.stringify({ note: 'ratchet: high and critical advisories per package (whole tree, dev included) may not rise; lower after fixing', ...current }, null, 1)}\n`);
    console.log('wrote audit-baseline.json');
  } else {
    const worse = compare(current, JSON.parse(fs.readFileSync(BASELINE, 'utf8')));
    if (worse.length) { console.error(`audit ratchet FAILED:\n  ${worse.join('\n  ')}`); process.exit(1); }
    console.log('audit ratchet holds');
  }
}
