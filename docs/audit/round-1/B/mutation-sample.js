// Round 1 audit, item B: do randomly chosen tests fail when the code under test is wrong?
// For each of 15 randomly chosen test files (seeded; 5 backend, 5 frontend, 5 ai_service), find the source module it imports, apply
// up to 6 different single-point mutations (one at a time, reverted with git checkout), run only that test file, and record whether
// any mutant made it fail. A file whose every mutant survived is reported for hand inspection.
// Run: node docs/audit/round-1/B/mutation-sample.js
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../../../..');
let seed = 20261222; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const walk = (d, f, acc = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === 'node_modules' || e.name === '__pycache__') continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p, f, acc); else if (f(p)) acc.push(p); } return acc; };
const pick = (arr, n) => { const a = [...arr]; const out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(rnd() * a.length), 1)[0]); return out; };
const be = walk(path.join(root, 'backend/test'), (p) => /\.test\.js$/.test(p) && !p.includes('integration'));
const fe = walk(path.join(root, 'frontend/src'), (p) => /\.test\.jsx?$/.test(p));
const py = walk(path.join(root, 'ai_service/tests'), (p) => /test_.*\.py$/.test(p));
const chosen = [...pick(be, 5).map((f) => ({ f, kind: 'be' })), ...pick(fe, 5).map((f) => ({ f, kind: 'fe' })), ...pick(py, 5).map((f) => ({ f, kind: 'py' }))];
const tryExt = (base) => { for (const x of ['', '.js', '.jsx', '/index.js']) { const p = base + x; if (fs.existsSync(p) && fs.statSync(p).isFile()) return p; } return null; };
function sourceOf({ f, kind }) {
  const t = fs.readFileSync(f, 'utf8');
  if (kind === 'py') { const m = [...t.matchAll(/from (ai_service(?:\.\w+)+) import|import (ai_service(?:\.\w+)+)/g)]; for (const x of m) { const mod = (x[1] || x[2]).replace(/\./g, '/'); const p = path.join(root, 'ai_service/src', mod + '.py'); if (fs.existsSync(p)) return p; } return null; }
  if (kind === 'fe') { const sib = f.replace(/\.test(\.\w+)$/, '$1'); if (fs.existsSync(sib)) return sib; }
  for (const m of t.matchAll(/(?:require\(|from\s+)['"](\.[^'"]+)['"]/g)) { const p = tryExt(path.resolve(path.dirname(f), m[1])); if (p && /[\\/](src)[\\/]/.test(p) && !/\.test\./.test(p)) return p; }
  return null;
}
const OPS_JS = [[/===/, '!=='], [/\s&&\s/, ' || '], [/return true;/, 'return false;'], [/return false;/, 'return true;'], [/ > (?=\w)/, ' >= '], [/ < (?=\w)/, ' <= '], [/\+\+/, '--'], [/ \+ (?=\w)/, ' - '], [/\bif \(!/, 'if ('], [/\bif \((?!!)/, 'if (!']];
const OPS_PY = [[/ == /, ' != '], [/ and /, ' or '], [/return True/, 'return False'], [/return False/, 'return True'], [/ > (?=\w)/, ' >= '], [/ < (?=\w)/, ' <= '], [/ \+ (?=\w)/, ' - '], [/\bif not /, 'if '], [/\bif (?!not )/, 'if not ']];
function mutants(src, kind) {
  const lines = src.split('\n'); const ops = kind === 'py' ? OPS_PY : OPS_JS; const out = [];
  const bodyStart = lines.findIndex((l, i) => i > 5 && /function|def |=>/.test(l)) || 0;
  for (const [re, rep] of ops) { for (let i = Math.max(0, bodyStart); i < lines.length; i++) { const l = lines[i]; if (/^\s*(\/\/|\*|\/\*|#|import |from |const .*require)/.test(l) || /['"`].*(===|&&|>|<).*['"`]/.test(l) && !/^\s*(if|return)/.test(l)) continue; if (re.test(l)) { const nl = lines.slice(); nl[i] = l.replace(re, rep); out.push({ line: i + 1, from: l.trim().slice(0, 70), to: nl[i].trim().slice(0, 70), text: nl.join('\n') }); break; } } }
  return out;
}
const run = (c) => { const cwd = c.kind === 'be' ? 'backend' : c.kind === 'fe' ? 'frontend' : 'ai_service'; const rel = path.relative(path.join(root, cwd), c.f); const cmd = c.kind === 'py' ? ['python', ['-m', 'pytest', '-q', '-x', rel]] : ['npx', ['vitest', 'run', rel]]; const r = spawnSync(cmd[0], cmd[1], { cwd: path.join(root, cwd), encoding: 'utf8', shell: process.platform === 'win32', timeout: 240000 }); return r.status; };
const report = [];
for (const c of chosen) {
  const rel = path.relative(root, c.f).replace(/\\/g, '/'); const srcPath = sourceOf(c);
  if (!srcPath) { console.log(`SKIP  ${rel}: no source module found`); report.push({ rel, result: 'no source module found' }); continue; }
  const srel = path.relative(root, srcPath).replace(/\\/g, '/'); const original = fs.readFileSync(srcPath, 'utf8');
  if (run(c) !== 0) { console.log(`SKIP  ${rel}: fails before mutation`); report.push({ rel, result: 'fails before mutation' }); continue; }
  const ms = mutants(original, c.kind).slice(0, 6); let killed = null; const tried = [];
  for (const m of ms) {
    fs.writeFileSync(srcPath, m.text);
    try { const st = run(c); tried.push({ line: m.line, change: `${m.from}  ->  ${m.to}`, testFailed: st !== 0 }); if (st !== 0) { killed = m; break; } } finally { fs.writeFileSync(srcPath, original); }
  }
  spawnSync('git', ['checkout', '--', srel], { cwd: root });
  const res = killed ? `KILLED by mutant ${tried.length} of ${ms.length} tried` : ms.length ? `ALL ${ms.length} MUTANTS SURVIVED` : 'no mutation site found';
  console.log(`${killed ? 'ok   ' : 'WEAK '} ${rel}  [src ${srel}]  ${res}`); tried.forEach((t) => console.log(`        line ${t.line}: ${t.change}  => test ${t.testFailed ? 'FAILED (good)' : 'still passed'}`));
  report.push({ rel, src: srel, result: res, tried });
}
fs.writeFileSync(path.join(__dirname, '../B-mutation-sample.json'), JSON.stringify(report, null, 1));
