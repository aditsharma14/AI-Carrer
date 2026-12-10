import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { migrate, status, COLLECTION } = require('../src/migrations/runner');
const real = require('../src/migrations');

// The smallest db the runner needs: collections of plain documents keyed by _id, and an index list per collection.
function fakeDb() {
  const data = new Map();
  const idx = new Map();
  const docs = (n) => data.get(n) || data.set(n, new Map()).get(n);
  return {
    data,
    idx,
    listCollections: ({ name }) => ({ toArray: async () => (data.has(name) || idx.has(name) ? [{ name }] : []) }),
    collection: (n) => ({
      find: () => ({ toArray: async () => [...docs(n).values()] }),
      updateOne: async ({ _id }, { $set }) => void docs(n).set(_id, { ...(docs(n).get(_id) || { _id }), ...$set }),
      deleteOne: async ({ _id }) => void docs(n).delete(_id),
      createIndex: async (key, { name }) => void (idx.get(n) || idx.set(n, new Map()).get(n)).set(name, key),
      dropIndex: async (name) => {
        if (!idx.get(n)?.has(name)) throw new Error('index not found');
        idx.get(n).delete(name);
      },
      indexes: async () => [...(idx.get(n) || new Map()).keys()].map((name) => ({ name })),
    }),
  };
}

const mk = (id, log, extra = {}) => ({ id, description: id, up: async () => void log.push(`up ${id}`), down: async () => void log.push(`down ${id}`), ...extra });

describe('migration runner', () => {
  it('applies pending migrations once, in order; a second run applies nothing', async () => {
    const db = fakeDb();
    const log = [];
    const ms = [mk('0001_a', log), mk('0002_b', log)];
    expect((await migrate(db, ms)).ran.map((r) => r.id)).toEqual(['0001_a', '0002_b']);
    const second = await migrate(db, ms);
    expect(second.ran).toEqual([]);
    expect(second.skipped).toEqual(['0001_a', '0002_b']);
    expect(log).toEqual(['up 0001_a', 'up 0002_b']);
  });

  it('dry-run reports what would run, with the estimate, and writes nothing', async () => {
    const db = fakeDb();
    const log = [];
    const out = await migrate(db, [mk('0001_a', log, { estimate: async () => ({ docs: 7 }) })], { dryRun: true });
    expect(out).toMatchObject({ dryRun: true, ran: [{ id: '0001_a', estimate: { docs: 7 } }] });
    expect(log).toEqual([]);
    expect([...(db.data.get(COLLECTION)?.values() || [])]).toEqual([]);
  });

  it('down reverts newest first, forgets the record, and up can run again', async () => {
    const db = fakeDb();
    const log = [];
    const ms = [mk('0001_a', log), mk('0002_b', log)];
    await migrate(db, ms);
    expect((await migrate(db, ms, { direction: 'down' })).ran).toEqual([{ id: '0002_b' }]);
    expect((await migrate(db, ms, { direction: 'down', steps: 5 })).ran).toEqual([{ id: '0001_a' }]);
    expect((await status(db, ms)).every((r) => !r.applied)).toBe(true);
    await migrate(db, ms);
    expect(log).toEqual(['up 0001_a', 'up 0002_b', 'down 0002_b', 'down 0001_a', 'up 0001_a', 'up 0002_b']);
  });

  it('down with dry-run reverts nothing; down without a down function refuses before reverting anything', async () => {
    const db = fakeDb();
    const log = [];
    await migrate(db, [mk('0001_a', log)]);
    await migrate(db, [mk('0001_a', log)], { direction: 'down', dryRun: true });
    expect((await status(db, [mk('0001_a', log)]))[0].applied).toBe(true);
    const noDown = { id: '0001_a', up: async () => {} };
    const db2 = fakeDb();
    await migrate(db2, [noDown]);
    await expect(migrate(db2, [noDown], { direction: 'down' })).rejects.toThrow(/no down/);
    expect((await status(db2, [noDown]))[0].applied).toBe(true);
  });

  it('a crash after the work but before the record is repaired by running again (migrations are idempotent)', async () => {
    const db = fakeDb();
    let work = 0;
    const m = { id: '0001_a', up: async () => void (work += 1), down: async () => {} };
    await m.up(); // the work happened, the record did not
    await migrate(db, [m]);
    expect(work).toBe(2);
    expect((await status(db, [m]))[0].applied).toBe(true);
  });

  it('refuses to run when an applied migration was edited, and rejects malformed lists', async () => {
    const db = fakeDb();
    await migrate(db, [{ id: '0001_a', up: async () => {} }]);
    await expect(migrate(db, [{ id: '0001_a', up: async () => 'changed' }])).rejects.toThrow(/changed after it ran/);
    await expect(migrate(fakeDb(), [mk('0002_b', []), mk('0001_a', [])])).rejects.toThrow(/id order/);
    await expect(migrate(fakeDb(), [mk('0001_a', []), mk('0001_a', [])])).rejects.toThrow(/duplicate/);
    await expect(migrate(fakeDb(), [mk('first', [])])).rejects.toThrow(/look like/);
  });
});

describe('0001_audit_log_indexes_with_id', () => {
  const OLD = 'orgId_1_createdAt_-1';
  const NEWN = 'orgId_1_createdAt_-1__id_-1';
  const seedOld = async (db) => {
    await db.collection('auditlogs').createIndex({ orgId: 1, createdAt: -1 }, { name: OLD });
    await db.collection('auditlogs').createIndex({ orgId: 1, actorUserId: 1, createdAt: -1 }, { name: 'orgId_1_actorUserId_1_createdAt_-1' });
    await db.collection('auditlogs').createIndex({ orgId: 1, action: 1, createdAt: -1 }, { name: 'orgId_1_action_1_createdAt_-1' });
  };
  const have = async (db) => (await db.collection('auditlogs').indexes()).map((i) => i.name).sort();

  it('dry-run counts, up swaps old for new, up twice is a no-op, down restores the old set', async () => {
    const db = fakeDb();
    await seedOld(db);
    expect((await migrate(db, real, { dryRun: true })).ran[0].estimate).toEqual({ indexesToCreate: 3, indexesToDrop: 3 });
    expect(await have(db)).toContain(OLD);
    await migrate(db, real);
    const after = await have(db);
    expect(after).toContain(NEWN);
    expect(after).not.toContain(OLD);
    expect(after).toHaveLength(3);
    await migrate(db, real);
    expect(await have(db)).toEqual(after);
    await migrate(db, real, { direction: 'down' });
    expect(await have(db)).toContain(OLD);
    expect(await have(db)).not.toContain(NEWN);
  });

  it('works on a database that never had the collection (first deploy)', async () => {
    const db = fakeDb();
    await migrate(db, real);
    expect(await have(db)).toContain(NEWN);
  });
});
