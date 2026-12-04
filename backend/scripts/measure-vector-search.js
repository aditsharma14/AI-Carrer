#!/usr/bin/env node
// Measures how long the MongoDB vector store (ai/rag/mongoVectorStore.js) takes to answer a
// search as the number of stored chunks grows: it seeds N random vectors into one tenant,
// then times store.search() (pre-filter in MongoDB, cosine in the application) repeatedly.
// The raw numbers are the evidence behind docs/adr/0009; nothing here is estimated.
//
//   MEASURE_MONGODB_URI=mongodb://localhost:27017/ai_career_vector_bench node scripts/measure-vector-search.js [--out docs/measurements/vector-search.json]
//
// The database name must end in _vector_bench: the script DROPS it first.
// Options: --sizes 1000,5000,20000   --dim 768   --runs 21   --k 10
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : fallback;
};

const uri = process.env.MEASURE_MONGODB_URI;
if (!uri || !/_vector_bench(\?|$)/.test(uri)) {
  console.error('Set MEASURE_MONGODB_URI to a database whose name ends in _vector_bench (it is dropped first).');
  process.exit(2);
}
process.env.MONGODB_URI ||= uri;
process.env.JWT_ACCESS_SECRET ||= 'bench';
process.env.JWT_REFRESH_SECRET ||= 'bench';
process.env.EMBEDDING_PROVIDER ||= 'stub';

const sizes = arg('sizes', '1000,5000,20000').split(',').map(Number);
const dim = Number(arg('dim', 768));
const runs = Number(arg('runs', 21));
const k = Number(arg('k', 10));
const out = arg('out', null);

const mongoose = require('mongoose');
const { createMongoVectorStore } = require('../src/ai/rag/mongoVectorStore');
const { currentEmbeddingModel } = require('../src/ai/rag/embeddingModel');
const { encodeVector } = require('../src/ai/rag/vectorCodec');

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
const randomUnit = () => {
  const v = Array.from({ length: dim }, () => Math.random() * 2 - 1);
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return v.map((x) => x / norm);
};

async function main() {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const Embedding = require('../src/modules/retrieval/embedding.model');
  await Embedding.init();
  const collection = Embedding.collection;
  const model = currentEmbeddingModel();
  const orgId = new mongoose.Types.ObjectId();
  const otherOrg = new mongoose.Types.ObjectId();
  const build = await mongoose.connection.db.admin().buildInfo();
  const queryVector = randomUnit();

  const results = [];
  let seeded = 0;
  for (const n of sizes) {
    // Top the collection up to n chunks for the target tenant (4 chunks per owner, like a resume),
    // plus the same number for ANOTHER tenant, which the pre-filter must skip without cost to the answer.
    while (seeded < n) {
      const docs = [];
      for (let i = 0; i < 1000 && seeded < n; i += 1, seeded += 1) {
        const ownerId = new mongoose.Types.ObjectId();
        for (const org of [orgId, otherOrg]) {
          docs.push({
            orgId: org, ownerType: 'resumeVersion', ownerId, chunkIndex: 0, chunkType: 'experience',
            text: `chunk ${seeded} ` + 'x'.repeat(200), contentHash: crypto.randomBytes(8).toString('hex'),
            model, dimension: dim, vector: encodeVector(randomUnit()), createdAt: new Date(),
          });
        }
      }
      await collection.insertMany(docs, { ordered: false });
    }

    const store = createMongoVectorStore({ maxCandidates: 10_000_000 }); // uncapped, to measure the cost itself
    await store.search({ orgId, ownerType: 'resumeVersion', queryVector, k }); // warm-up, not counted
    const times = [];
    for (let r = 0; r < runs; r += 1) {
      const t0 = process.hrtime.bigint();
      const res = await store.search({ orgId, ownerType: 'resumeVersion', queryVector, k });
      times.push(Number(process.hrtime.bigint() - t0) / 1e6);
      if (res.scanned !== n) throw new Error(`expected to scan ${n} chunks, scanned ${res.scanned}`);
    }
    times.sort((a, b) => a - b);
    const sample = { n, dim, runs, k, medianMs: percentile(times, 50), p95Ms: percentile(times, 95), minMs: times[0], maxMs: times[times.length - 1], allMs: times };
    results.push(sample);
    console.log(`N=${n}  dim=${dim}  median ${sample.medianMs.toFixed(1)} ms  p95 ${sample.p95Ms.toFixed(1)} ms  (min ${sample.minMs.toFixed(1)}, max ${sample.maxMs.toFixed(1)})`);
  }

  const report = {
    measuredAt: new Date().toISOString(),
    what: 'MongoVectorStore.search over one tenant: pre-filter by orgId, ownerType and model in MongoDB, cosine in the application, no cap',
    environment: { node: process.version, platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0]?.model, cpus: os.cpus().length, memoryGb: Math.round(os.totalmem() / 2 ** 30), mongod: build.version, topology: 'single node, same machine as the script' },
    results,
  };
  if (out) {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`written to ${out}`);
  }
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
