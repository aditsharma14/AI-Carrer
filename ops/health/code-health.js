// R-20. Code health as ratchets, in plain Node (madge, knip and jscpd could not be installed next to TypeScript 7: peer conflict).
//   circular   require() cycles among backend/src files (what madge --circular reports)
//   unused     backend/src files nothing requires and that are not entry points (what knip reports for files)
//   complex    functions over the cyclomatic complexity cap (ESLint `complexity`), per file
//   duplicate  blocks of DUP_LINES identical normalised lines appearing in more than one place (what jscpd reports, much simpler)
//   node ops/health/code-health.js           compare with baseline.json: any increase fails, any decrease fails until lowered with --write
//   node ops/health/code-health.js --write   rewrite the baseline
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const SRC = path.join(ROOT, 'backend/src');
const BASELINE = path.join(__dirname, 'baseline.json');
const COMPLEXITY_CAP = 20;
const DUP_LINES = 12;
const ENTRY_POINTS = new Set(['server.js', 'worker.js', 'app.js']);

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
const rel = (f) => path.relative(ROOT, f).replace(/\\/g, '/');

function resolveRequire(from, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(from), spec);
  for (const c of [base, `${base}.js`, path.join(base, 'index.js')]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}

function graph(files) {
  const edges = new Map();
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const deps = new Set();
    for (const m of text.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)) { const r = resolveRequire(f, m[1]); if (r) deps.add(r); }
    edges.set(f, deps);
  }
  return edges;
}

// Strongly connected components with more than one file (Tarjan), plus self-requires.
function cycles(edges) {
  let index = 0; const stack = []; const on = new Set(); const idx = new Map(); const low = new Map(); const out = [];
  function visit(v) {
    idx.set(v, index); low.set(v, index); index += 1; stack.push(v); on.add(v);
    for (const w of edges.get(v) || []) {
      if (!edges.has(w)) continue;
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = []; let w;
      do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1) out.push(comp.map(rel).sort());
    }
  }
  for (const v of edges.keys()) if (!idx.has(v)) visit(v);
  return out;
}

function unused(edges) {
  const required = new Set();
  for (const deps of edges.values()) deps.forEach((d) => required.add(d));
  // files loaded by path string elsewhere (scripts, tests, config) count as used
  const others = [...walk(path.join(ROOT, 'backend/scripts')), ...walk(path.join(ROOT, 'backend/test')), ...walk(path.join(ROOT, 'backend/eval')).filter(Boolean)].map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  // A file that holds only JSDoc typedefs (its code is `module.exports = {};`) is imported by type, `import('./x').T`, which no require shows.
  const typeOnly = (/** @type {string} */ f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').trim() === 'module.exports = {};';
  return [...edges.keys()].filter((f) => !typeOnly(f) && !required.has(f) && !ENTRY_POINTS.has(path.basename(f)) && !others.includes(path.basename(f, '.js'))).map(rel).sort();
}

function duplicates(files) {
  const seen = new Map();
  let dupBlocks = 0;
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//') && l.length > 3 && !/^[{}()[\];,]+$/.test(l));
    for (let i = 0; i + DUP_LINES <= lines.length; i += DUP_LINES) {
      const key = lines.slice(i, i + DUP_LINES).join('\n');
      if (seen.has(key) && seen.get(key) !== f) dupBlocks += 1;
      else seen.set(key, f);
    }
  }
  return dupBlocks;
}

async function complexity(files) {
  const { ESLint } = require(path.join(ROOT, 'backend/node_modules/eslint'));
  const eslint = new ESLint({ cwd: path.join(ROOT, 'backend'), overrideConfigFile: true, overrideConfig: [{ files: ['**/*.js'], languageOptions: { ecmaVersion: 2023, sourceType: 'commonjs' }, rules: { complexity: ['error', COMPLEXITY_CAP] } }] });
  const results = await eslint.lintFiles(files);
  const per = {};
  for (const r of results) { const n = r.messages.filter((m) => m.ruleId === 'complexity').length; if (n) per[rel(r.filePath)] = n; }
  return per;
}

async function measure() {
  const files = walk(SRC);
  const edges = graph(files);
  const cyc = cycles(edges);
  const unusedFiles = unused(edges);
  const cx = await complexity(files);
  return {
    circular: cyc.length,
    unusedFiles: unusedFiles.length,
    complexFunctions: Object.values(cx).reduce((a, b) => a + b, 0),
    duplicateBlocks: duplicates(files),
    detail: { cycles: cyc, unused: unusedFiles, complexByFile: cx },
  };
}

module.exports = { cycles, resolveRequire, measure, COMPLEXITY_CAP, DUP_LINES };

if (require.main === module) {
  measure().then((m) => {
    const { detail, ...nums } = m;
    console.log(JSON.stringify(nums));
    if (process.argv.includes('--write')) {
      fs.writeFileSync(BASELINE, `${JSON.stringify({ note: `ratchet: numbers only go down. complexity cap ${COMPLEXITY_CAP}, duplicate window ${DUP_LINES} lines`, ...nums, detail }, null, 1)}\n`);
      console.log('wrote baseline.json');
      return;
    }
    const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
    const bad = [];
    for (const k of Object.keys(nums)) {
      if (nums[k] > base[k]) bad.push(`${k}: ${nums[k]} > baseline ${base[k]}`);
      else if (nums[k] < base[k]) bad.push(`${k}: ${nums[k]} < baseline ${base[k]} (lower the baseline: --write)`);
    }
    if (bad.length) { console.error(`code health ratchet FAILED:\n  ${bad.join('\n  ')}`); process.exit(1); }
    console.log('code health ratchet holds');
  }).catch((e) => { console.error(e); process.exit(1); });
}
