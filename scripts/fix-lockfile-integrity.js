#!/usr/bin/env node
// Fills ONLY `resolved` and `integrity` on lockfile entries that lack them, from the npm registry.
// Never touches version, dependencies or any other field. Usage: node scripts/fix-lockfile-integrity.js [path/to/package-lock.json] [--dry]
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

const REGISTRY = 'https://registry.npmjs.org';
const file = path.resolve(process.argv.find((a, i) => i > 1 && !a.startsWith('--')) || 'backend/package-lock.json');
const dry = process.argv.includes('--dry');

function view(name, version) {
  return new Promise((resolve) => {
    const cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFile(cmd, ['view', `${name}@${version}`, 'dist.tarball', 'dist.integrity', '--json', `--registry=${REGISTRY}`],
      { shell: process.platform === 'win32', maxBuffer: 1 << 20 }, (err, stdout) => {
        if (err) return resolve(null);
        try {
          const j = JSON.parse(stdout);
          const o = Array.isArray(j) ? j[0] : j;
          const tarball = o['dist.tarball'] ?? o.dist?.tarball;
          const integrity = o['dist.integrity'] ?? o.dist?.integrity;
          resolve(tarball && integrity ? { resolved: tarball, integrity } : null);
        } catch { resolve(null); }
      });
  });
}

(async () => {
  const raw = fs.readFileSync(file, 'utf8');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lock = JSON.parse(raw);
  const todo = Object.entries(lock.packages).filter(([k, v]) => k && !v.link && !v.inBundle && !v.bundled && !/^(file:|\.)/.test(v.resolved || '') && (!v.integrity || !v.resolved) && v.version);
  const notFound = [];
  let fixed = 0;
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async ([key, entry]) => {
      const name = entry.name || key.replace(/^.*node_modules\//, '');
      const d = await view(name, entry.version);
      if (!d || !d.resolved.startsWith(`${REGISTRY}/`)) { notFound.push(`${name}@${entry.version}`); return; }
      // Same key order npm writes: version, resolved, integrity, then the rest.
      const { version, ...rest } = entry;
      delete rest.resolved; delete rest.integrity;
      lock.packages[key] = { version, resolved: d.resolved, integrity: d.integrity, ...rest };
      fixed += 1;
    }));
  }
  console.log(`entries to fix: ${todo.length}, fixed: ${fixed}, not found: ${notFound.length}`);
  if (notFound.length) console.log(`not found: ${notFound.join(', ')}`);
  if (!dry && fixed) fs.writeFileSync(file, JSON.stringify(lock, null, 2).replace(/\n/g, eol) + (raw.endsWith('\n') ? eol : ''));
})();
