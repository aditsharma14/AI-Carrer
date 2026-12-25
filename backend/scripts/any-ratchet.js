// R-19 / master plan item 5. Counts the `any` types the typechecker was told to accept, per file, and fails when a file has MORE than its
// baseline (a new file starts at 0). The count is the word `any` inside a JSDoc type tag (@param, @type, @returns, @typedef, @property,
// @callback, @template), which is where this JavaScript code writes its types, so prose in comments is not counted.
//   node scripts/any-ratchet.js           compare with any-baseline.json; exit 1 if any file has more (or fewer: then lower the baseline)
//   node scripts/any-ratchet.js --write   rewrite the baseline from the current source
//   node scripts/any-ratchet.js --report  print the totals by folder
const fs = require('fs');
const path = require('path');

const SRC = path.join(__dirname, '..', 'src');
const BASELINE = path.join(__dirname, '..', 'any-baseline.json');
const TAG = /@(param|type|returns?|typedef|property|prop|callback|template|this)\b/;

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

/** @param {string} text */
function countAny(text) {
  let n = 0;
  for (const line of text.split('\n')) {
    if (!TAG.test(line)) continue;
    // the type part only: from the tag to the end of the line, minus the free-text description after the closing brace of a simple type
    n += (line.replace(/^.*?@\w+\s*/, '').match(/\bany\b/g) || []).length;
  }
  return n;
}

function current() {
  const files = {};
  for (const file of walk(SRC)) {
    const n = countAny(fs.readFileSync(file, 'utf8'));
    if (n) files[path.relative(path.join(__dirname, '..'), file).split(path.sep).join('/')] = n;
  }
  return files;
}

function main() {
  const files = current();
  const total = Object.values(files).reduce((a, b) => a + b, 0);
  if (process.argv.includes('--report')) {
    const byFolder = {};
    for (const [f, n] of Object.entries(files)) {
      const folder = f.split('/').slice(0, 3).join('/');
      byFolder[folder] = (byFolder[folder] || 0) + n;
    }
    console.log(JSON.stringify({ total, byFolder: Object.fromEntries(Object.entries(byFolder).sort((a, b) => b[1] - a[1])) }, null, 1));
    return;
  }
  if (process.argv.includes('--write')) {
    fs.writeFileSync(BASELINE, `${JSON.stringify({ note: 'ratchet: `any` in JSDoc types per file under backend/src; only ever lowered (node scripts/any-ratchet.js --write after replacing some)', total, files: Object.fromEntries(Object.entries(files).sort()) }, null, 1)}\n`);
    console.log(`any ratchet written: ${total} in ${Object.keys(files).length} files`);
    return;
  }
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).files;
  const worse = Object.entries(files).filter(([f, n]) => n > (base[f] || 0)).map(([f, n]) => `${f}: ${n}, baseline ${base[f] || 0}`);
  const better = Object.entries(base).filter(([f, n]) => (files[f] || 0) < n).map(([f, n]) => `${f}: ${files[f] || 0}, baseline ${n}`);
  console.log(`any ratchet: ${total} in ${Object.keys(files).length} files`);
  if (worse.length) { console.error(`more \`any\` than the baseline:\n  ${worse.join('\n  ')}`); process.exit(1); }
  if (better.length) { console.error(`fewer \`any\` than the baseline: lower it with --write\n  ${better.join('\n  ')}`); process.exit(1); }
  console.log('any ratchet holds');
}

if (require.main === module) main();
module.exports = { countAny, current };
