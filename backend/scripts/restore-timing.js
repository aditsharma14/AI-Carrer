// How long a backup and a restore take for a database of a given size, measured, so the restore time in docs/BACKUP_RESTORE.md is a number
// and not a target. Synthetic documents only, in two throwaway databases on the integration stack; both are dropped at the end.
//   node scripts/restore-timing.js [--docs 200000] [--uri mongodb://localhost:27117/?directConnection=true] [--out file.json]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { dumpDatabase, restoreDatabase, verifyRestore } = require('./backup-lib');

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
const DOCS = Number(arg('docs', 200000));
const base = arg('uri', 'mongodb://localhost:27117/?directConnection=true');
const stamp = Date.now();
const source = `restore_timing_${stamp}_source`;
const target = `restore_timing_${stamp}_target`;
const withDb = (name) => base.replace('/?', `/${name}?`);
const seconds = (t0) => Math.round((Date.now() - t0) / 10) / 100;

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(base)) throw new Error('this seeds and drops databases: only a local stack');
  const client = await mongoose.createConnection(withDb(source)).asPromise();
  const db = client.db;
  const bytes = () => db.stats().then((s) => s.dataSize);
  const t0 = Date.now();
  const text = 'Backend engineer with Node.js, MongoDB and React experience. '.repeat(8);
  // users, resumes, applications and audit entries in roughly the proportions of the application
  const plan = [['users', 0.1], ['resumes', 0.1], ['resumeversions', 0.15], ['applications', 0.25], ['auditlogs', 0.4]];
  for (const [name, share] of plan) {
    const n = Math.round(DOCS * share);
    for (let from = 0; from < n; from += 5000) {
      const batch = Array.from({ length: Math.min(5000, n - from) }, (_, i) => ({ name: `${name} ${from + i}`, email: `${crypto.randomUUID()}@example.test`, rawText: name === 'resumeversions' ? text : undefined, status: 'applied', history: [{ at: new Date(), to: 'applied' }], createdAt: new Date(), updatedAt: new Date() }));
      await db.collection(name).insertMany(batch, { ordered: false });
    }
    await db.collection(name).createIndex({ createdAt: 1 });
  }
  const seeded = { documents: DOCS, bytes: await bytes(), seconds: seconds(t0) };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'restore-timing-'));
  let result;
  try {
    const t1 = Date.now();
    const manifest = await dumpDatabase(db, dir);
    const backupSeconds = seconds(t1);
    const dumpBytes = fs.readdirSync(dir).reduce((sum, f) => sum + fs.statSync(path.join(dir, f)).size, 0);
    const targetClient = await mongoose.createConnection(withDb(target)).asPromise();
    try {
      const t2 = Date.now();
      await restoreDatabase(targetClient.db, dir);
      const restoreSeconds = seconds(t2);
      const t3 = Date.now();
      const verdict = await verifyRestore(targetClient.db, manifest);
      result = { seeded, backup: { seconds: backupSeconds, dumpBytes }, restore: { seconds: restoreSeconds }, verify: { seconds: seconds(t3), ok: verdict.ok, documents: verdict.documents } };
      await targetClient.dropDatabase();
    } finally {
      await targetClient.close();
    }
  } finally {
    await client.dropDatabase();
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const out = { measuredAt: new Date().toISOString(), host: 'one Windows machine, Docker Desktop, MongoDB 7 in a container, the script as a local node process; synthetic documents', ...result };
  if (arg('out')) fs.writeFileSync(path.resolve(arg('out')), `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
  if (!result.verify.ok) process.exitCode = 1;
}
main().catch((err) => { console.error(err.message); process.exit(1); });
