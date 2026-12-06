#!/usr/bin/env node
// Creates embeddings for every current resume version and open job that has none under the
// current embedding model, and removes vectors left by a previous model (RAG-01). Safe to
// run twice: a second run finds nothing to do.
//
//   node scripts/backfill-embeddings.js              queue embed jobs (the workers do the work)
//   node scripts/backfill-embeddings.js --inline     embed here, in this process
//   add --refresh to also re-check resumes that already have vectors: chunks whose text changed (the masking of
//   names and graduation years, ADR 0014) are embedded again and stale rows removed; unchanged resumes cost reads only.
//
// Run it once after deploying persisted embeddings, and again after changing
// EMBEDDING_PROVIDER or EMBEDDING_MODEL.
const { connectDb, disconnectDb } = require('../src/config/db');
const { backfillEmbeddings } = require('../src/modules/retrieval/backfill');

async function main() {
  const mode = process.argv.includes('--inline') ? 'inline' : 'enqueue';
  await connectDb();
  try {
    const summary = await backfillEmbeddings({ mode, refresh: process.argv.includes('--refresh'), log: (line) => console.error(line) });
    console.log(JSON.stringify(summary, null, 2));
    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    await disconnectDb();
    if (mode === 'enqueue') process.exit(process.exitCode || 0); // the queue connection would keep the process alive
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
