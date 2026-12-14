// node scripts/restore.js --uri mongodb://.../new_empty_db --from ./backups/2026-12-14
// Refuses a database that already has collections. Verifies counts, per-collection checksums and indexes after restoring.
const mongoose = require('mongoose');
const { restoreDatabase, verifyRestore } = require('./backup-lib');

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const uri = arg('uri');
  const from = arg('from');
  if (!uri || !from) throw new Error('usage: node scripts/restore.js --uri <empty target database uri> --from <backup directory>  (no default URI on purpose)');
  await mongoose.connect(uri);
  try {
    const { manifest, restored } = await restoreDatabase(mongoose.connection.db, from);
    const verdict = await verifyRestore(mongoose.connection.db, manifest);
    console.log(JSON.stringify({ restoredInto: mongoose.connection.db.databaseName, collections: restored.length, documents: verdict.documents, integrity: verdict.ok ? 'ok' : verdict.problems }));
    if (!verdict.ok) process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((err) => { console.error(err.message); process.exit(1); });
