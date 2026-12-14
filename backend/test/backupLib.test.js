import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { dumpDatabase, restoreDatabase, verifyRestore, canonical, sha256 } = require('../scripts/backup-lib');

// A tiny in-memory stand-in for a driver Db, enough to exercise the dump/restore logic without a database. The real database path is
// exercised in CI by scripts/backup-restore-check.js (a real MongoDB, seeded, backed up, restored into an empty database, verified).
function fakeDb(name, data = {}, options = {}) {
  const store = new Map(Object.entries(data).map(([k, v]) => [k, [...v]]));
  const indexes = new Map(Object.keys(data).map((k) => [k, [{ name: '_id_', key: { _id: 1 }, v: 2 }, ...(options.extra?.[k] || [])]]));
  const collection = (cname) => ({
    find: () => ({ sort: () => (async function* gen() { for (const d of [...(store.get(cname) || [])].sort((a, b) => (a._id > b._id ? 1 : -1))) yield d; })() }),
    indexes: async () => indexes.get(cname) || [],
    insertMany: async (docs) => { store.get(cname).push(...docs); },
    createIndex: async (key, opts) => { indexes.get(cname).push({ key, name: opts.name, ...opts }); },
  });
  return {
    databaseName: name,
    listCollections: () => ({ toArray: async () => [...store.keys()].map((n) => ({ name: n, type: 'collection', options: {} })) }),
    createCollection: async (n) => { store.set(n, []); indexes.set(n, [{ name: '_id_', key: { _id: 1 }, v: 2 }]); },
    collection,
  };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'backup-unit-'));
const docs = { users: [{ _id: 'a', email: 'a@x.test', at: new Date('2026-01-02T03:04:05Z') }, { _id: 'b', email: 'b@x.test', at: new Date('2026-02-02T03:04:05Z') }], notes: [] };
const extra = { users: [{ name: 'email_1', key: { email: 1 }, unique: true, v: 2 }] };

describe('backup and restore library', () => {
  it('round-trips documents (dates included), counts, checksums and indexes into an empty database', async () => {
    const dir = tmp();
    const manifest = await dumpDatabase(fakeDb('src', docs, { extra }), dir);
    expect(manifest.collections.map((c) => [c.name, c.count])).toEqual([['notes', 0], ['users', 2]]);
    const target = fakeDb('dst');
    const { manifest: m } = await restoreDatabase(target, dir);
    const verdict = await verifyRestore(target, m);
    expect(verdict).toMatchObject({ ok: true, collections: 2, documents: 2 });
    expect((await target.collection('users').indexes()).some((i) => i.name === 'email_1' && i.unique)).toBe(true);
  });

  it('refuses to restore into a database that already has collections', async () => {
    const dir = tmp();
    await dumpDatabase(fakeDb('src', docs), dir);
    await expect(restoreDatabase(fakeDb('prod', { users: [] }), dir)).rejects.toThrow(/not empty/);
  });

  it('detects a corrupted backup file before writing anything', async () => {
    const dir = tmp();
    await dumpDatabase(fakeDb('src', docs), dir);
    fs.appendFileSync(path.join(dir, 'users.ndjson'), '{"_id":"zzz"}\n');
    const target = fakeDb('dst');
    await expect(restoreDatabase(target, dir)).rejects.toThrow(/corrupt/);
  });

  it('verify fails when restored content differs from the backup', async () => {
    const dir = tmp();
    await dumpDatabase(fakeDb('src', docs), dir);
    const target = fakeDb('dst');
    const { manifest } = await restoreDatabase(target, dir);
    await target.collection('users').insertMany([{ _id: 'c', email: 'c@x.test' }]);
    expect((await verifyRestore(target, manifest)).problems.join()).toMatch(/users: 3 documents, expected 2/);
  });

  it('writes canonical lines whose checksum is stable', () => {
    expect(sha256(canonical({ _id: 1, d: new Date(0) }))).toBe(sha256(canonical({ _id: 1, d: new Date(0) })));
  });
});
