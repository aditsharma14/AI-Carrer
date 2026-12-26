// Per-file mutation thresholds. Stryker's own "break" is one global number; this checks each file
// against backend/mutation-thresholds.json (the achieved score minus a small margin) and fails below any.
//   node scripts/check-mutation.js <group: unit|claims> <mutation.json> [...]
const fs = require('fs');
const path = require('path');

const thresholds = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'mutation-thresholds.json'), 'utf8'));
const scoreOf = (mutants) => {
  const detected = mutants.filter((m) => ['Killed', 'Timeout'].includes(m.status)).length;
  const valid = mutants.filter((m) => !['Ignored', 'CompileError', 'RuntimeError'].includes(m.status)).length;
  return valid === 0 ? 100 : (detected / valid) * 100;
};

// One file can be in several reports (a big file is mutated in slices, one job each): its mutants are put together before it is scored.
const mutantsOf = {};
const [group, ...reports] = process.argv.slice(2);
for (const file of reports) {
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const [name, data] of Object.entries(report.files)) (mutantsOf[name.split(path.sep).join('/')] ||= []).push(...data.mutants);
}
const scores = Object.fromEntries(Object.entries(mutantsOf).map(([name, mutants]) => [name, scoreOf(mutants)]));
let failed = 0;
for (const [name, min] of Object.entries(thresholds[group] || {})) {
  const got = scores[name];
  const ok = got !== undefined && got >= min;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${got === undefined ? 'not in report' : got.toFixed(2)} (min ${min})`);
  if (!ok) failed += 1;
}
process.exit(failed ? 1 : 0);
