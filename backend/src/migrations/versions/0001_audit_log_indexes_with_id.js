// The audit-log page sorts by (createdAt desc, _id desc). The old indexes stop at createdAt, so Mongo sorted in memory
// (found by test/integration/queryPlans.test.js). Create the three indexes that include _id, then drop the three they replace.
const NEW = [
  [{ orgId: 1, createdAt: -1, _id: -1 }, 'orgId_1_createdAt_-1__id_-1'],
  [{ orgId: 1, actorUserId: 1, createdAt: -1, _id: -1 }, 'orgId_1_actorUserId_1_createdAt_-1__id_-1'],
  [{ orgId: 1, action: 1, createdAt: -1, _id: -1 }, 'orgId_1_action_1_createdAt_-1__id_-1'],
];
const OLD = [
  [{ orgId: 1, createdAt: -1 }, 'orgId_1_createdAt_-1'],
  [{ orgId: 1, actorUserId: 1, createdAt: -1 }, 'orgId_1_actorUserId_1_createdAt_-1'],
  [{ orgId: 1, action: 1, createdAt: -1 }, 'orgId_1_action_1_createdAt_-1'],
];
const NAME = 'auditlogs';

/**
 * @param {{ listCollections: (arg0: { name: string; }) => { (): any; new (): any; toArray: { (): any; new (): any; }; }; collection: (arg0: string) => { (): any; new (): any; indexes: { (): any; new (): any; }; }; }} db
 */
async function names(db) {
  const exists = (await db.listCollections({ name: NAME }).toArray()).length > 0;
  return exists ? new Set((await db.collection(NAME).indexes()).map((/** @type {{ name: any; }} */ i) => i.name)) : new Set();
}

module.exports = {
  id: '0001_audit_log_indexes_with_id',
  description: 'audit log indexes carry _id so the (createdAt, _id) page sort is served by the index',
  /**
   * @param {any} db
   */
  async estimate(db) {
    const have = await names(db);
    return { indexesToCreate: NEW.filter(([, n]) => !have.has(n)).length, indexesToDrop: OLD.filter(([, n]) => have.has(n)).length };
  },
  /**
   * @param {{ collection: (arg0: string) => any; }} db
   */
  async up(db) {
    const col = db.collection(NAME);
    for (const [key, name] of NEW) await col.createIndex(key, { name }); // createIndex with the same name and key is a no-op
    const have = await names(/** @type {any} */ (db));
    for (const [, name] of OLD) if (have.has(name)) await col.dropIndex(name);
  },
  /**
   * @param {{ collection: (arg0: string) => any; }} db
   */
  async down(db) {
    const col = db.collection(NAME);
    for (const [key, name] of OLD) await col.createIndex(key, { name });
    const have = await names(/** @type {any} */ (db));
    for (const [, name] of NEW) if (have.has(name)) await col.dropIndex(name);
  },
};
