// 5a. `tsc --checkJs --strict` over all of frontend/src (frontend/tsconfig.check.json; JavaScript and JSX, no TypeScript files), as a ratchet:
//   node scripts/typecheck-ratchet.cjs           compare with typecheck-baseline.json; exit 1 if any file has MORE errors than its baseline
//                                               (a new file with errors counts), or FEWER (then lower the baseline: --write)
//   node scripts/typecheck-ratchet.cjs --write   rewrite typecheck-baseline.json from the current run
// Prints the number of files in the checked program, how many are clean, and the error total. Needs the root devDependency `typescript`
// (npm ci at the repository root).
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '../..');
const BASELINE = path.join(__dirname, '..', 'typecheck-baseline.json');
const FRONT = 'frontend';

const ERROR_LINE = /^(.+?)\((\d+),(\d+)\): error (TS\d+): /;
function parseErrors(output) {
  const perFile = {};
  for (const line of output.split(/\r?\n/)) {
    const m = ERROR_LINE.exec(line);
    if (m) perFile[m[1].replace(/\\/g, '/')] = (perFile[m[1].replace(/\\/g, '/')] || 0) + 1;
  }
  return perFile;
}

function compare(current, baseline) {
  const worse = [];
  const better = [];
  for (const f of new Set([...Object.keys(current), ...Object.keys(baseline)])) {
    const now = current[f] || 0;
    const before = baseline[f] || 0;
    if (now > before) worse.push(`${f}: ${now} errors, baseline ${before}`);
    else if (now < before) better.push(`${f}: ${now} errors, baseline ${before}`);
  }
  return { worse, better };
}

function run() {
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const config = path.join(FRONT, 'tsconfig.check.json');
  const base = ['-p', config, '--pretty', 'false'];
  const out = spawnSync(process.execPath, [tsc, ...base], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const files = spawnSync(process.execPath, [tsc, ...base, '--listFilesOnly'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const programFiles = files.stdout.split(/\r?\n/).map((f) => f.replace(/\\/g, '/')).filter((f) => /\/frontend\/src\/.*\.jsx?$/.test(f));
  return { perFile: parseErrors(out.stdout + out.stderr), checked: programFiles.length };
}

module.exports = { parseErrors, compare };

if (require.main === module) {
  const { perFile, checked } = run();
  const total = Object.values(perFile).reduce((a, b) => a + b, 0);
  const clean = checked - Object.keys(perFile).length;
  console.log(`typecheck (strict, checkJs): ${checked} files in the program, ${clean} clean (${((100 * clean) / checked).toFixed(1)}%), ${total} errors in ${Object.keys(perFile).length} files`);
  if (process.argv.includes('--write')) {
    fs.writeFileSync(BASELINE, `${JSON.stringify({ note: 'ratchet: per-file strict checkJs error counts; only ever lowered (node scripts/typecheck-ratchet.cjs --write after fixing)', total, filesChecked: checked, files: Object.fromEntries(Object.entries(perFile).sort()) }, null, 1)}\n`);
    console.log('wrote typecheck-baseline.json');
  } else {
    const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).files;
    const { worse, better } = compare(perFile, baseline);
    if (worse.length) { console.error(`type errors increased:\n  ${worse.join('\n  ')}`); process.exit(1); }
    if (better.length) { console.error(`type errors decreased: lower the baseline with --write\n  ${better.slice(0, 20).join('\n  ')}`); process.exit(1); }
    console.log('typecheck ratchet holds');
  }
}
