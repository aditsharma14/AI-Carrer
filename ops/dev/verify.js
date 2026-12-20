// `npm run verify`: everything CI checks that can run on a laptop, one stage at a time, each with a clear PASS/FAIL line and,
// on failure, the exact command to re-run. Stops at the first failing stage unless --keep-going is given.
//   npm run verify [-- --quick] [-- --keep-going]       --quick skips the frontend build and the backend test suite
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const QUICK = process.argv.includes('--quick');
const KEEP_GOING = process.argv.includes('--keep-going');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const STAGES = [
  { name: 'backend lint', dir: 'backend', args: ['run', 'lint'], why: 'ESLint found a problem in the backend' },
  { name: 'backend types (strict checkJs ratchet)', dir: 'backend', args: ['run', 'typecheck'], why: 'a file has more type errors than backend/typecheck-baseline.json allows (or fewer: lower the baseline)' },
  { name: 'backend tests', dir: 'backend', args: ['test'], why: 'a backend unit test failed', slow: true },
  { name: 'frontend format', dir: 'frontend', args: ['run', 'format:check'], why: 'Prettier would change a frontend file: run npm run format in frontend' },
  { name: 'frontend lint', dir: 'frontend', args: ['run', 'lint'], why: 'ESLint found a problem in the frontend' },
  { name: 'frontend types (strict checkJs ratchet)', dir: 'frontend', args: ['run', 'typecheck'], why: 'a frontend file has more type errors than frontend/typecheck-baseline.json allows (or fewer: run with --write)' },
  { name: 'frontend tests', dir: 'frontend', args: ['run', 'test'], why: 'a frontend test failed', slow: true },
  { name: 'frontend build and bundle budget', dir: 'frontend', args: ['run', 'build'], then: ['run', 'check:bundle'], why: 'the build failed or a bundle is over budget (frontend/scripts/check-bundle.mjs)', slow: true },
];

function run(stage) {
  const cwd = path.join(ROOT, stage.dir);
  const steps = [stage.args, stage.then].filter(Boolean);
  for (const args of steps) {
    const r = spawnSync(npm, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
    if (r.status !== 0) return `cd ${stage.dir} && npm ${args.join(' ')}`;
  }
  return null;
}

const failed = [];
for (const [i, stage] of STAGES.entries()) {
  const label = `[${i + 1}/${STAGES.length}] ${stage.name}`;
  if (QUICK && stage.slow) { console.log(`SKIP ${label} (--quick)`); continue; }
  console.log(`\n=== ${label}`);
  const failedCommand = run(stage);
  if (failedCommand) {
    console.error(`\nFAIL ${label}\n  why:    ${stage.why}\n  re-run: ${failedCommand}`);
    failed.push(stage.name);
    if (!KEEP_GOING) break;
  } else console.log(`PASS ${label}`);
}
if (failed.length) { console.error(`\nverify FAILED: ${failed.join('; ')}`); process.exit(1); }
console.log('\nverify PASSED');
