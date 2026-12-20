// Versioned, idempotent schema migrations (task 12b).
//
// A migration is { id: '0001_name', description, up(db), down(db), estimate?(db) }. Applied ids are recorded in the
// `schema_migrations` collection with a checksum of the migration's code. The runner:
//   - applies pending migrations in id order, once (a second run applies nothing);
//   - refuses to run if an already-applied migration's code has changed (an applied migration is history, not a draft);
//   - dry-run reads and reports what WOULD run (and `estimate` counts, where a migration provides one); it writes nothing;
//   - down reverts the last `steps` applied migrations, newest first, and needs every one of them to define `down`.
// Every migration must itself be safe to run twice (two runners starting together, or a crash between the work and the
// record, are both possible); the record is written with an upsert for the same reason.
const crypto = require('node:crypto');

const COLLECTION = 'schema_migrations';
const checksum = (/** @type {{ id: any; up: any; down: any; }} */ m) => crypto.createHash('sha256').update(`${m.id}\n${m.up}\n${m.down || ''}`).digest('hex').slice(0, 16);

/**
 * @param {any[]} migrations
 */
function validate(migrations) {
  const ids = migrations.map((/** @type {{ id: any; }} */ m) => m.id);
  if (ids.some((/** @type {string} */ id) => !/^\d{4}_[a-z0-9_]+$/.test(id))) throw new Error('migration ids look like 0001_name');
  if (new Set(ids).size !== ids.length) throw new Error('duplicate migration id');
  if (ids.join() !== [...ids].sort().join()) throw new Error('migrations must be listed in id order');
  for (const m of migrations) if (typeof m.up !== 'function') throw new Error(`${m.id}: up is required`);
}

/**
 * @param {{ collection: (arg0: string) => { (): any; new (): any; find: { (arg0: {}): { (): any; new (): any; toArray: { (): any; new (): any; }; }; new (): any; }; }; }} db
 * @param {any[]} migrations
 */
async function status(db, migrations) {
  validate(migrations);
  const applied = new Map((await db.collection(COLLECTION).find({}).toArray()).map((/** @type {{ _id: any; }} */ r) => [r._id, r]));
  return migrations.map((/** @type {{ id: any; }} */ m) => ({ id: m.id, applied: applied.has(m.id), changed: applied.has(m.id) && applied.get(m.id).checksum !== checksum(/** @type {any} */ (m)) }));
}

/**
 * @param {{ collection: (arg0: string) => { (): any; new (): any; updateOne: { (arg0: { _id: any; }, arg1: { $set: { checksum: string; appliedAt: Date; }; }, arg2: { upsert: boolean; }): any; new (): any; }; deleteOne: { (arg0: { _id: any; }): any; new (): any; }; }; }} db
 * @param {{ map: (arg0: (m: any) => any[]) => Iterable<readonly [any, any]> | null | undefined; }} migrations
 */
async function migrate(db, migrations, { direction = 'up', dryRun = false, steps = 1 } = {}) {
  const rows = await status(/** @type {any} */ (db), migrations);
  const changed = rows.filter((/** @type {{ changed: any; }} */ r) => r.changed);
  if (changed.length) throw new Error(`applied migration changed after it ran: ${changed.map((/** @type {{ id: any; }} */ r) => r.id).join(', ')}`);
  const byId = new Map(migrations.map((/** @type {{ id: any; }} */ m) => [m.id, m]));
  /** @type {any} */
  const report = { direction, dryRun, ran: [], skipped: [] };

  if (direction === 'up') {
    for (const r of rows) {
      if (r.applied) {
        report.skipped.push(r.id);
        continue;
      }
      const m = byId.get(r.id);
      if (dryRun) {
        report.ran.push({ id: m.id, description: m.description, estimate: m.estimate ? await m.estimate(db) : null });
        continue;
      }
      await m.up(db);
      await db.collection(COLLECTION).updateOne({ _id: m.id }, { $set: { checksum: checksum(m), appliedAt: new Date() } }, { upsert: true });
      report.ran.push({ id: m.id });
    }
    return report;
  }

  const toRevert = rows.filter((/** @type {{ applied: any; }} */ r) => r.applied).reverse().slice(0, steps);
  for (const r of toRevert) if (typeof byId.get(r.id).down !== 'function') throw new Error(`${r.id} has no down; nothing was reverted`);
  for (const r of toRevert) {
    if (dryRun) {
      report.ran.push({ id: r.id });
      continue;
    }
    await byId.get(r.id).down(db);
    await db.collection(COLLECTION).deleteOne({ _id: r.id });
    report.ran.push({ id: r.id });
  }
  return report;
}

module.exports = { migrate, status, checksum, COLLECTION };
