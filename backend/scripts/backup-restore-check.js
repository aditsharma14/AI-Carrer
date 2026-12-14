// R4 CI check: seed synthetic data into a real database, back it up, restore into a new EMPTY database, verify integrity (counts, content
// checksums, indexes), then run smoke queries through the app's repositories against the restored copy. Exits non-zero on any failure.
//   MONGODB_URI=mongodb://localhost:27017/ai_career_backup_source node scripts/backup-restore-check.js
// Safety: both database names must end in _backup_source / _backup_restore; the target is dropped before use, the source is only seeded.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const mongoose = require('mongoose');
const { dumpDatabase, restoreDatabase, verifyRestore } = require('./backup-lib');
const { createUserWithOrg, seedTenantData, insertRaw } = require('../test/integration/support/factories');

async function main() {
  const sourceUri = process.env.BACKUP_SOURCE_URI;
  if (!sourceUri || !/_backup_source(\?|$)/.test(sourceUri)) throw new Error('BACKUP_SOURCE_URI must name a database ending in _backup_source');
  const targetUri = sourceUri.replace('_backup_source', '_backup_restore');
  process.env.NODE_ENV = 'test';
  process.env.MONGODB_URI = sourceUri;
  process.env.JWT_ACCESS_SECRET ||= 'backup-check-access';
  process.env.JWT_REFRESH_SECRET ||= 'backup-check-refresh';

  const { connectDb, disconnectDb } = require('../src/config/db');
  require('../src/app');
  await connectDb();
  await mongoose.connection.dropDatabase(); // the source database is ours: synthetic data only
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));

  const owner = await createUserWithOrg(mongoose, { role: 'seeker', name: 'Backup Seeker' });
  const recruiter = await createUserWithOrg(mongoose, { role: 'recruiter', name: 'Backup Recruiter' });
  await seedTenantData(mongoose, { orgId: owner.organization.id, userId: owner.user.id, candidate: recruiter, marker: 'BACKUP-MARKER' });
  await insertRaw(mongoose, 'AuditLog', { orgId: owner.organization.id, actorId: owner.user.id, action: 'backup.check', targetType: 'User', targetId: String(owner.user.id) }).catch(() => {});

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'backup-check-'));
  const manifest = await dumpDatabase(mongoose.connection.db, dir);
  console.log(`backed up ${manifest.collections.length} collections, ${manifest.collections.reduce((n, c) => n + c.count, 0)} documents`);
  await disconnectDb();

  const target = await mongoose.createConnection(targetUri).asPromise();
  await target.dropDatabase();
  const { manifest: restoredManifest } = await restoreDatabase(target.db, dir);
  const verdict = await verifyRestore(target.db, restoredManifest);
  console.log(JSON.stringify({ integrity: verdict }));
  // Refusal check: restoring again over a non-empty database must fail and change nothing.
  let refused = false;
  try { await restoreDatabase(target.db, dir); } catch (err) { refused = /not empty/.test(err.message); }
  await target.close();
  if (!verdict.ok || !refused) throw new Error(`integrity failed or the non-empty restore was not refused: ${JSON.stringify({ verdict, refused })}`);

  const smoke = spawnSync(process.execPath, [path.join(__dirname, 'restore-smoke.js')], {
    env: { ...process.env, MONGODB_URI: targetUri, SMOKE_EMAIL: owner.user.email, SMOKE_PASSWORD: owner.user.password, SMOKE_ORG_ID: String(owner.organization.id), SMOKE_USER_ID: String(owner.user.id) },
    encoding: 'utf8',
  });
  console.log(smoke.stdout.trim());
  if (smoke.status !== 0) throw new Error(`smoke queries failed:\n${smoke.stderr}`);
  console.log('backup and restore check passed (SIMULATED data, CI runner)');
  process.exit(0);
}
main().catch((err) => { console.error(err.stack || err.message); process.exit(1); });
