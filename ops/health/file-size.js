// File-size gate: no source file under backend/src or ai_service/src may have more than MAX_LINES lines. Split by responsibility, not by
// line count alone (see docs/CODE_HEALTH.md). `node ops/health/file-size.js` exits 1 and lists the offenders.
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const MAX_LINES = 300;
const DIRS = [['backend/src', /\.js$/], ['ai_service/src', /\.py$/]];

function walk(dir, pattern, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules' && entry.name !== '__pycache__') walk(full, pattern, out); }
    else if (pattern.test(entry.name)) out.push(full);
  }
  return out;
}

function lineCount(file) {
  const text = fs.readFileSync(file, 'utf8');
  return text === '' ? 0 : text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n').length;
}

// Stryker (inPlace) rewrites the mutated files with its switch code, so their line count is not the source's. The gate runs on the real
// source in every other job, so an instrumented file is skipped here rather than the limit being raised.
const STRYKER_MARKER = '__STRYKER_ACTIVE_MUTANT__';
function isInstrumented(file) {
  return fs.readFileSync(file, 'utf8').includes(STRYKER_MARKER);
}

function oversized(root = ROOT, max = MAX_LINES, dirs = DIRS) {
  const found = [];
  for (const [dir, pattern] of dirs) {
    const base = path.join(root, dir);
    if (!fs.existsSync(base)) continue;
    for (const file of walk(base, pattern)) {
      if (isInstrumented(file)) continue;
      const lines = lineCount(file);
      if (lines > max) found.push({ file: path.relative(root, file).replace(/\\/g, '/'), lines });
    }
  }
  return found.sort((a, b) => b.lines - a.lines);
}

module.exports = { oversized, lineCount, MAX_LINES };

if (require.main === module) {
  const found = oversized();
  if (found.length) {
    console.error(`file size gate FAILED: ${found.length} file(s) over ${MAX_LINES} lines\n` + found.map((f) => `  ${f.lines}  ${f.file}`).join('\n'));
    process.exit(1);
  }
  console.log(`file size gate holds: no file over ${MAX_LINES} lines in backend/src or ai_service/src`);
}
