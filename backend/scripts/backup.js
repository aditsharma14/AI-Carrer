// node scripts/backup.js --uri mongodb://... --out ./backups/2026-12-14   (read-only: it never writes to the database)
const mongoose = require('mongoose');
const { dumpDatabase } = require('./backup-lib');

const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const uri = arg('uri') || process.env.MONGODB_URI;
  const out = arg('out');
  if (!uri || !out) throw new Error('usage: node scripts/backup.js --uri <mongodb uri> --out <directory>');
  await mongoose.connect(uri);
  try {
    const manifest = await dumpDatabase(mongoose.connection.db, out);
    console.log(JSON.stringify({ backedUp: manifest.database, collections: manifest.collections.length, documents: manifest.collections.reduce((n, c) => n + c.count, 0), out }));
  } finally {
    await mongoose.disconnect();
  }
}
main().catch((err) => { console.error(err.message); process.exit(1); });
