#!/usr/bin/env node
// R5. Lockfile pinning checks (JavaScript, no dependencies). Fails when:
//  - a package-lock.json is missing for a package.json, or is older than lockfileVersion 2;
//  - an installed package has no `integrity` hash, or resolves from anywhere but https://registry.npmjs.org/;
//  - a git/http(s) dependency is pinned by branch instead of a commit (resolved without a 40-hex commit);
//  - a Dockerfile or workflow installs with `npm install` instead of `npm ci` (which honours the lockfile exactly).
// Usage: node ops/security/check-supply-chain.js [repoRoot]   (exit 1 on any finding)
const fs = require('node:fs');
const path = require('node:path');

const PROJECTS = ['.', 'backend', 'frontend', 'e2e'];
const REGISTRY = 'https://registry.npmjs.org/';

function checkLock(lock, label, unpinned = []) {
  const findings = [];
  if (!(lock.lockfileVersion >= 2)) findings.push(`${label}: lockfileVersion ${lock.lockfileVersion} is older than 2`);
  for (const [name, pkg] of Object.entries(lock.packages || {})) {
    if (name === '' || pkg.link) continue;
    const id = name.replace(/^.*node_modules\//, '');
    if (pkg.bundled || pkg.inBundle) continue;
    // Some lockfile entries carry an integrity hash but no `resolved` URL (npm then uses the registry); the hash is the pin, so
    // that is accepted and counted, not failed. What must hold: a hash on every entry, and a registry URL when a URL is present.
    if (!pkg.resolved) { if (!pkg.integrity) unpinned.push(id); continue; }
    if (/^git\+|^github:/.test(pkg.resolved)) {
      if (!/#[0-9a-f]{40}$/.test(pkg.resolved)) findings.push(`${label}: ${id} is a git dependency not pinned to a commit`);
      continue;
    }
    if (!pkg.resolved.startsWith(REGISTRY)) findings.push(`${label}: ${id} resolves from ${pkg.resolved.split('/').slice(0, 3).join('/')}, not the npm registry`);
    if (!pkg.integrity) findings.push(`${label}: ${id} has no integrity hash`);
  }
  return findings;
}

function checkInstallCommands(text, label) {
  return text.split(/\r?\n/)
    .map((line, i) => ({ line: line.replace(/#.*$/, ''), n: i + 1 }))
    .filter(({ line }) => /\bnpm (install|i)\b(?!\s+-g)/.test(line) && !/npm install -g/.test(line))
    .map(({ n }) => `${label}:${n}: uses \`npm install\`; use \`npm ci\` so the lockfile is honoured exactly`);
}

function run(root = path.resolve(__dirname, '../..')) {
  const findings = [];
  const counted = {};
  const baselinePath = path.join(root, 'ops/security/supply-chain-baseline.json');
  const baseline = fs.existsSync(baselinePath) ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')) : {};
  for (const dir of PROJECTS) {
    const pkgPath = path.join(root, dir, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;
    const label = path.join(dir, 'package-lock.json').split(path.sep).join('/');
    const lockPath = path.join(root, dir, 'package-lock.json');
    if (!fs.existsSync(lockPath)) { findings.push(`${label}: missing (package.json present)`); continue; }
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    const unpinned = [];
    findings.push(...checkLock(lock, label, unpinned));
    counted[label] = { packages: Object.keys(lock.packages || {}).length - 1, unhashed: unpinned.length };
    // Entries with neither a hash nor a URL exist in the backend lockfile today. A ratchet, not a pass: the count may fall (then lower
    // the baseline) but never rise. Regenerating the lockfile to fill them in is an owner decision (it rewrites a generated file).
    const allowed = baseline[label] ?? 0;
    if (unpinned.length > allowed) findings.push(`${label}: ${unpinned.length} entries have no integrity hash and no resolved URL, baseline allows ${allowed} (new: ${unpinned.slice(0, 5).join(', ')}...)`);
    else if (unpinned.length < allowed) findings.push(`${label}: only ${unpinned.length} unhashed entries now, lower the baseline in ops/security/supply-chain-baseline.json from ${allowed} (ratchet)`);
  }
  const files = ['backend/Dockerfile', 'frontend/Dockerfile', 'Dockerfile.single', '.github/workflows/ci.yml'];
  for (const f of files) {
    const p = path.join(root, f);
    if (fs.existsSync(p)) findings.push(...checkInstallCommands(fs.readFileSync(p, 'utf8'), f));
  }
  return { findings, counted };
}

module.exports = { run, checkLock, checkInstallCommands };

if (require.main === module) {
  const { findings, counted } = run(process.argv[2]);
  for (const [label, n] of Object.entries(counted)) console.log(`${label}: ${n.packages} packages checked, ${n.unhashed} without a hash`);
  if (findings.length) {
    console.error(findings.map((f) => `  - ${f}`).join('\n'));
    console.error(`supply-chain check FAILED: ${findings.length} finding(s)`);
    process.exit(1);
  }
  console.log('supply-chain check passed');
}
