// node scripts/migrate.js [up|down|status] [--dry-run] [--steps N]   (needs MONGODB_URI like the API)
const mongoose = require('mongoose');
const { connectDb } = require('../src/config/db');
const { migrate, status } = require('../src/migrations/runner');
const migrations = require('../src/migrations');

(async () => {
  const args = process.argv.slice(2);
  const cmd = args.find((a) => ['up', 'down', 'status'].includes(a)) || 'status';
  const steps = Number(args[args.indexOf('--steps') + 1]) || 1;
  await connectDb();
  const db = mongoose.connection.db;
  const out = cmd === 'status' ? await status(db, migrations) : await migrate(db, migrations, { direction: cmd, dryRun: args.includes('--dry-run'), steps });
  console.log(JSON.stringify(out, null, 2));
  await mongoose.disconnect();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
