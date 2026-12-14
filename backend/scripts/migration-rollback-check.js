// R6 CI check: on a database holding synthetic seed data, every migration's `down` restores the state it started from.
// Newest first, for each migration: snapshot (every document and index of every collection, except the ledger) -> down -> snapshot ->
// up -> snapshot. Down must change indexes and leave the old set the migration documents; no document may change; up must restore the
// first snapshot exactly; the ledger must follow.
//   MONGODB_URI=mongodb://localhost:27017/ai_career_migration_check?directConnection=true node scripts/migration-rollback-check.js
// Safety: the database name must end in _migration_check; it is dropped first. Synthetic data only.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const { canonical } = require('./backup-lib');
const { createUserWithOrg, seedTenantData, insertRaw } = require('../test/integration/support/factories');

// What each migration's down must leave behind, written by hand from the migration's own OLD/NEW lists (not computed from the output).
const EXPECTED_REVERTED_INDEXES = {
  '0001_audit_log_indexes_with_id': {
    collection: 'auditlogs',
    present: ['orgId_1_createdAt_-1', 'orgId_1_actorUserId_1_createdAt_-1', 'orgId_1_action_1_createdAt_-1'],
    absent: ['orgId_1_createdAt_-1__id_-1', 'orgId_1_actorUserId_1_createdAt_-1__id_-1', 'orgId_1_action_1_createdAt_-1__id_-1'],
  },
};

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

async function snapshot(db) {
  const out = {};
  for (const { name } of await db.listCollections({}, { nameOnly: true }).toArray()) {
    if (name.startsWith('system.') || name === 'schema_migrations') continue;
    const docs = (await db.collection(name).find({}).toArray()).map((d) => canonical(d)).sort();
    const indexes = (await db.collection(name).indexes()).map((i) => `${i.name}:${canonical(i.key)}:${i.unique ? 'u' : ''}${i.sparse ? 's' : ''}${i.partialFilterExpression ? canonical(i.partialFilterExpression) : ''}`).sort();
    out[name] = { documents: docs.length, documentsHash: sha(docs.join('\n')), indexes };
  }
  return out;
}

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri || !/_migration_check(\?|$)/.test(uri)) throw new Error('MONGODB_URI must name a database ending in _migration_check');
  process.env.NODE_ENV = 'test';
  process.env.JWT_ACCESS_SECRET ||= 'migration-check-access';
  process.env.JWT_REFRESH_SECRET ||= 'migration-check-refresh';
  const { connectDb, disconnectDb } = require('../src/config/db');
  require('../src/app');
  const { migrate, status } = require('../src/migrations/runner');
  const migrations = require('../src/migrations');
  await connectDb();
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  const db = mongoose.connection.db;

  const owner = await createUserWithOrg(mongoose, { role: 'seeker', name: 'Migration Seeker' });
  const recruiter = await createUserWithOrg(mongoose, { role: 'recruiter', name: 'Migration Recruiter' });
  await seedTenantData(mongoose, { orgId: owner.organization.id, userId: owner.user.id, candidate: recruiter, marker: 'MIGRATION-MARKER' });
  await insertRaw(mongoose, 'AuditLog', { orgId: owner.organization.id, actorId: owner.user.id, action: 'migration.check', targetType: 'User', targetId: String(owner.user.id) }).catch(() => {});

  // The models already build the current indexes, so the seeded database IS the "all migrations applied" state: record that in the ledger,
  // then walk down one migration at a time (newest first) and back up, and compare. Data must never change; indexes must come back exactly.
  await migrate(db, migrations, { direction: 'up' });
  const results = [];
  for (let k = migrations.length - 1; k >= 0; k -= 1) {
    const m = migrations[k];
    const upto = migrations.slice(0, k + 1);
    if (typeof m.down !== 'function') throw new Error(`${m.id} has no down`);
    const applied = await snapshot(db);
    await migrate(db, upto, { direction: 'down', steps: 1 });
    const reverted = await snapshot(db);
    const ledgerCleared = (await status(db, migrations)).find((r) => r.id === m.id).applied === false;
    await migrate(db, upto, { direction: 'up' });
    const reapplied = await snapshot(db);
    const dataKept = Object.keys(applied).every((c) => applied[c].documentsHash === reverted[c]?.documentsHash && applied[c].documentsHash === reapplied[c]?.documentsHash);
    const expect = EXPECTED_REVERTED_INDEXES[m.id];
    const expectedHolds = !expect || (expect.present.every((n) => reverted[expect.collection].indexes.some((i) => i.startsWith(`${n}:`))) && expect.absent.every((n) => !reverted[expect.collection].indexes.some((i) => i.startsWith(`${n}:`))));
    results.push({
      id: m.id,
      downChangedIndexes: JSON.stringify(applied) !== JSON.stringify(reverted),
      documentsUnchangedByDownAndUp: dataKept,
      upAfterDownRestoredExactState: JSON.stringify(applied) === JSON.stringify(reapplied),
      ledgerCleared,
      revertedStateMatchesTheMigrationsOwnOldSet: expectedHolds,
    });
  }
  const collections = Object.keys(await snapshot(db)).length;
  const documents = Object.values(await snapshot(db)).reduce((n, c) => n + c.documents, 0);
  console.log(JSON.stringify({ migrations: results, seededCollections: collections, seededDocuments: documents }, null, 2));
  await disconnectDb();
  if (results.some((r) => Object.values(r).some((v) => v === false))) throw new Error('a migration round trip (down, then up) did not restore the state exactly, or down changed nothing');
  console.log('migration rollback check passed (SIMULATED seed data)');
  process.exit(0);
}
main().catch((err) => { console.error(err.stack || err.message); process.exit(1); });
