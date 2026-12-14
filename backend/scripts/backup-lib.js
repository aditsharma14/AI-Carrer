// Logical backup and restore of a MongoDB database in pure JavaScript (R4): no mongodump/mongorestore binaries needed, so the same
// scripts run on a laptop, in CI and in a container. One canonical EJSON line per document, written in _id order, one file per
// collection, plus the indexes and options of each collection and a manifest with counts and SHA-256 checksums.
//
// Scope and limits (also in docs/BACKUP_RESTORE.md): this is a logical dump of a quiet database, not a point-in-time snapshot of a busy one
// (a replica-set snapshot or Atlas continuous backup is the production mechanism); a collection is read as the dump runs, so writes made
// during the dump may or may not be included. Restore only ever writes into an EMPTY database.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('mongoose');

const { EJSON } = mongoose.mongo.BSON;
const FORMAT = 1;
const BATCH = 500;

const canonical = (doc) => EJSON.stringify(doc, { relaxed: false });
const sha256 = (text) => crypto.createHash('sha256').update(text).digest('hex');

async function userCollections(db) {
  const all = await db.listCollections({}, { nameOnly: false }).toArray();
  return all.filter((c) => c.type !== 'view' && !c.name.startsWith('system.')).sort((a, b) => a.name.localeCompare(b.name));
}

// Checksum of what is IN the database, in _id order. The dump records it and verify() recomputes it on the restored data, so a
// restore is judged against the data itself and not against the dump files.
async function collectionDigest(db, name) {
  const hash = crypto.createHash('sha256');
  let count = 0;
  for await (const doc of db.collection(name).find({}).sort({ _id: 1 })) {
    hash.update(`${canonical(doc)}\n`);
    count += 1;
  }
  return { count, sha256: hash.digest('hex') };
}

async function dumpDatabase(db, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const collections = [];
  for (const info of await userCollections(db)) {
    const file = `${info.name}.ndjson`;
    const out = fs.createWriteStream(path.join(dir, file));
    let count = 0;
    const hash = crypto.createHash('sha256');
    for await (const doc of db.collection(info.name).find({}).sort({ _id: 1 })) {
      const line = `${canonical(doc)}\n`;
      hash.update(line);
      if (!out.write(line)) await new Promise((resolve) => out.once('drain', resolve));
      count += 1;
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())));
    const indexes = await db.collection(info.name).indexes();
    fs.writeFileSync(path.join(dir, `${info.name}.meta.json`), JSON.stringify({ options: info.options || {}, indexes }, null, 2));
    collections.push({ name: info.name, file, count, sha256: hash.digest('hex'), indexes: indexes.length });
  }
  const manifest = { format: FORMAT, database: db.databaseName, createdAt: new Date().toISOString(), collections };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

function readManifest(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  if (manifest.format !== FORMAT) throw new Error(`unsupported backup format ${manifest.format}`);
  return manifest;
}

async function restoreDatabase(db, dir) {
  const existing = await userCollections(db);
  if (existing.length) throw new Error(`refusing to restore: database "${db.databaseName}" is not empty (${existing.length} collections). Restore into a new, empty database.`);
  const manifest = readManifest(dir);
  const restored = [];
  for (const entry of manifest.collections) {
    const text = fs.readFileSync(path.join(dir, entry.file), 'utf8');
    if (sha256(text) !== entry.sha256) throw new Error(`backup file ${entry.file} is corrupt (checksum mismatch)`);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, `${entry.name}.meta.json`), 'utf8'));
    await db.createCollection(entry.name, meta.options || {});
    const lines = text.split('\n').filter(Boolean);
    for (let i = 0; i < lines.length; i += BATCH) {
      await db.collection(entry.name).insertMany(lines.slice(i, i + BATCH).map((line) => EJSON.parse(line, { relaxed: false })), { ordered: true });
    }
    for (const index of meta.indexes.filter((x) => x.name !== '_id_')) {
      const { key, v, ns, ...options } = index;
      await db.collection(entry.name).createIndex(key, options);
    }
    restored.push({ name: entry.name, count: lines.length });
  }
  return { manifest, restored };
}

// Integrity: every collection restored with the same document count AND the same checksum as at backup time, and every index back.
async function verifyRestore(db, manifest) {
  const problems = [];
  for (const entry of manifest.collections) {
    const digest = await collectionDigest(db, entry.name);
    if (digest.count !== entry.count) problems.push(`${entry.name}: ${digest.count} documents, expected ${entry.count}`);
    else if (digest.sha256 !== entry.sha256) problems.push(`${entry.name}: content checksum differs`);
    const indexes = await db.collection(entry.name).indexes();
    if (indexes.length !== entry.indexes) problems.push(`${entry.name}: ${indexes.length} indexes, expected ${entry.indexes}`);
  }
  return { ok: problems.length === 0, problems, collections: manifest.collections.length, documents: manifest.collections.reduce((n, c) => n + c.count, 0) };
}

module.exports = { dumpDatabase, restoreDatabase, verifyRestore, collectionDigest, readManifest, canonical, sha256, FORMAT };
