#!/usr/bin/env node
// R6. One-command rollback planner.
//   node ops/release/rollback.js <previous-version-tag> [--apply]
// Compares the migrations in the CURRENT checkout with the ones at the target tag, and prints the exact steps to return to that release:
//   1. schema: how many migrations to run down (only migrations the target tag does not have) - `npm run migrate -- down --steps N`
//   2. code:   the image tags to redeploy (ghcr.io/<owner>/ai-career-api:<version> and ai-career-web:<version>)
// Without --apply it only prints. With --apply it runs step 1 (needs MONGODB_URI) and still only PRINTS step 2: redeploying is done on
// the host (Render, compose, ...) and this repository holds no credentials for it. Refuses when a migration the target lacks has no `down`.
const { execFileSync, spawnSync } = require('node:child_process');
const path = require('node:path');

const MIGRATIONS_DIR = 'backend/src/migrations/versions';
const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const idsAt = (ref, cwd) => {
  let out = '';
  try { out = git(['ls-tree', '--name-only', ref, `${MIGRATIONS_DIR}/`], cwd); } catch { /* the tag has no migrations directory */ }
  return out.split('\n').filter(Boolean).map((f) => path.basename(f, '.js')).sort();
};

function plan({ target, cwd = process.cwd(), owner = '<owner>' }) {
  try { git(['rev-parse', '--verify', `${target}^{commit}`], cwd); } catch { throw new Error(`unknown tag or ref: ${target}`); }
  const current = idsAt('HEAD', cwd);
  const atTarget = new Set(idsAt(target, cwd));
  const newer = current.filter((id) => !atTarget.has(id));
  const notReversible = newer.filter((id) => !/\bdown\b/.test(git(['show', `HEAD:${MIGRATIONS_DIR}/${id}.js`], cwd)));
  const version = target.replace(/^v/, '');
  return {
    target,
    migrationsToRevert: newer.slice().reverse(),
    notReversible,
    migrateCommand: newer.length ? `npm run migrate -- down --steps ${newer.length}` : null,
    redeploy: [`ghcr.io/${owner}/ai-career-api:${version}`, `ghcr.io/${owner}/ai-career-web:${version}`],
  };
}

function format(p) {
  const out = [`Rollback to ${p.target}`];
  if (p.notReversible.length) out.push(`  BLOCKED: no down() in ${p.notReversible.join(', ')}; restore from a backup instead (docs/BACKUP_RESTORE.md)`);
  else if (p.migrateCommand) out.push(`  1. schema (in backend/): ${p.migrateCommand}   # reverts ${p.migrationsToRevert.join(', ')}`);
  else out.push('  1. schema: nothing to revert (this release added no migration)');
  out.push(`  2. code: redeploy ${p.redeploy.join(' and ')}`);
  out.push('  3. verify: npm run check:deployment, then watch /ready and the alerts in docs/RUNBOOK.md');
  return out.join('\n');
}

module.exports = { plan, format, idsAt };

if (require.main === module) {
  const target = process.argv.find((a, i) => i >= 2 && !a.startsWith('--'));
  if (!target) { console.error('usage: node ops/release/rollback.js <previous-version-tag> [--apply]'); process.exit(2); }
  const owner = process.env.GITHUB_REPOSITORY_OWNER || '<owner>';
  const p = plan({ target, owner });
  console.log(format(p));
  if (p.notReversible.length) process.exit(1);
  if (process.argv.includes('--apply') && p.migrateCommand) {
    const r = spawnSync('npm', ['run', 'migrate', '--', 'down', '--steps', String(p.migrationsToRevert.length)], { cwd: path.join(__dirname, '../../backend'), stdio: 'inherit', shell: process.platform === 'win32' });
    process.exit(r.status ?? 1);
  }
}
