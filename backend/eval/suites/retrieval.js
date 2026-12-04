const { baselines } = require('../lib/baselines');
const m = require('../lib/metrics');
const { chunkText } = require('../../src/ai/rag/chunking');
const { bm25Rank } = require('../../src/ai/rag/lexical');
const { reciprocalRankFusion } = require('../../src/ai/rag/fusion');
const { cosine } = require('../../src/ai/rag/vectorCodec');

// Retrieval quality, method against method, on the labeled relevance data (RAG-01).
//
// For every query, all resumes are ranked five ways and compared with the labels:
//   keyword     share of the job's required skills named in the text (an applicant-tracking filter)
//   tfidf       tf-idf cosine over whole documents (classic information retrieval)
//   bm25        the production lexical ranker (ai/rag/lexical.js) over resume CHUNKS, best chunk per resume
//   embeddings  cosine between the query vector and each chunk vector, best chunk per resume
//   hybrid      bm25 and embeddings fused by reciprocal rank fusion (ai/rag/fusion.js): what
//               recruiter search does, minus the recency rerank (these resumes carry no dates)
// It uses the production chunker, ranker, fusion and cosine; only the storage differs
// (here the vectors are held in memory, in production they are read from the Embedding collection).
//
// Two queries per job: its full description, and a short "title: skills" line, which is how a
// recruiter actually types.
//
// WITH THE STUB EMBEDDER the embeddings and hybrid rows mean nothing: the stub's vectors carry
// no semantics. The run still protects the plumbing (chunking, BM25, fusion, the metrics) and the
// lexical rows. Real conclusions need a real embedding model (see docs/RETRIEVAL_RESULTS.md).
const METHODS = ['keyword', 'tfidf', 'bm25', 'embeddings', 'hybrid'];
const RELEVANT = 2; // grade >= 2 counts as a real fit, the same threshold the match suite uses for MRR/precision
const EMBED_BATCH = 32;

const recallAt = (ranked, k) => {
  const total = ranked.filter((g) => g >= RELEVANT).length;
  return total === 0 ? null : ranked.slice(0, k).filter((g) => g >= RELEVANT).length / total;
};

// resumeIds ordered best first, with anything the method scored zero (or never saw) appended
// in id order, so every method ranks the same full set and the metrics are comparable.
const complete = (ids, allIds) => {
  const seen = new Set(ids);
  return [...ids, ...allIds.filter((id) => !seen.has(id)).sort()];
};

const bestPerResume = (scoredChunks, chunkOwner) => {
  const best = new Map();
  for (const { id, score } of scoredChunks) {
    const owner = chunkOwner.get(id);
    if (!best.has(owner)) best.set(owner, score);
  }
  return [...best.keys()]; // scoredChunks arrive best first, so first sight is the best chunk
};

async function embedAll(aiClient, texts, inputType, onProgress) {
  const out = [];
  for (let i = 0; i < texts.length; i += EMBED_BATCH) {
    out.push(...(await aiClient.embedMany(texts.slice(i, i + EMBED_BATCH), { inputType })));
    onProgress?.(Math.min(i + EMBED_BATCH, texts.length), texts.length);
  }
  return out;
}

async function runRetrieval({ resumes, jobs, relevance, aiClient, onProgress }) {
  const resumeIds = resumes.map((r) => r.id);
  const resumeById = new Map(resumes.map((r) => [r.id, r]));

  // Chunks, once.
  const chunks = [];
  const chunkOwner = new Map();
  for (const r of resumes) {
    chunkText(r.text, 'text').forEach((chunk, i) => {
      const id = `${r.id}:${i}`;
      chunks.push({ id, text: chunk.text });
      chunkOwner.set(id, r.id);
    });
  }
  const queries = jobs.flatMap((job) => [
    { id: `${job.id}:description`, kind: 'description', job, text: job.description },
    { id: `${job.id}:skills`, kind: 'skills', job, text: `${job.title}: ${job.requiredSkills.join(', ')}` },
  ]);

  // One batched pass over the corpus and one over the queries: nothing is embedded twice.
  const started = performance.now();
  const chunkVectors = await embedAll(aiClient, chunks.map((c) => c.text), 'document', (i, n) => onProgress?.(`embedding corpus ${i}/${n}`));
  const corpusMs = performance.now() - started;
  const queryStarted = performance.now();
  const queryVectors = await embedAll(aiClient, queries.map((q) => q.text), 'query');
  const queryMs = performance.now() - queryStarted;

  const perQuery = [];
  for (const [qi, query] of queries.entries()) {
    const grades = relevance[query.job.id];
    const orders = {};
    orders.keyword = m.rankBy(resumeIds.map((id) => ({ id })), (x) => baselines.keyword(query.job, resumes)[x.id]).map((x) => x.id);
    const tfidf = baselines.tfidf({ ...query.job, description: query.text }, resumes);
    orders.tfidf = m.rankBy(resumeIds.map((id) => ({ id })), (x) => tfidf[x.id]).map((x) => x.id);

    const lexical = bestPerResume(bm25Rank(query.text, chunks), chunkOwner);
    orders.bm25 = complete(lexical, resumeIds);

    const semanticChunks = chunks.map((c, i) => ({ id: c.id, score: cosine(queryVectors[qi], chunkVectors[i]) })).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
    const semantic = bestPerResume(semanticChunks, chunkOwner);
    orders.embeddings = complete(semantic, resumeIds);

    orders.hybrid = complete(reciprocalRankFusion([lexical, semantic]).map((f) => f.id), resumeIds);

    const row = { id: query.id, jobId: query.job.id, kind: query.kind, text: query.text, relevant: Object.values(grades).filter((g) => g >= RELEVANT).length, methods: {}, orders: {} };
    for (const method of METHODS) {
      const ranked = orders[method].map((id) => grades[id]);
      row.methods[method] = { ndcg10: m.ndcg(ranked, 10), recall5: recallAt(ranked, 5), recall10: recallAt(ranked, 10), recall20: recallAt(ranked, 20), mrr: m.reciprocalRank(ranked, RELEVANT) };
      row.orders[method] = orders[method].slice(0, 10);
    }
    perQuery.push({ ...row, grades });
  }

  const scorable = perQuery.filter((q) => q.relevant > 0);
  const metrics = { queries: perQuery.length, scorableQueries: scorable.length, chunks: chunks.length, corpusEmbedMs: corpusMs, queryEmbedMs: queryMs };
  const byMethod = {};
  for (const method of METHODS) {
    const values = (key) => scorable.map((q) => q.methods[method][key]).filter((v) => v !== null);
    byMethod[method] = { ndcg10: m.mean(values('ndcg10')), recall5: m.mean(values('recall5')), recall10: m.mean(values('recall10')), recall20: m.mean(values('recall20')), mrr: m.mean(values('mrr')) };
    for (const [key, value] of Object.entries(byMethod[method])) metrics[`${method}.${key}`] = value;
  }

  // Error analysis: the ten queries the hybrid ranker served worst, with what it missed and
  // what it ranked above the real fits. A query whose labels are all grade 0 is not scored.
  const worstTen = [...scorable]
    .sort((a, b) => a.methods.hybrid.ndcg10 - b.methods.hybrid.ndcg10 || (a.id < b.id ? -1 : 1))
    .slice(0, 10)
    .map((q) => {
      const describe = (id) => ({ id, grade: q.grades[id], archetype: resumeById.get(id).archetype, style: resumeById.get(id).style });
      const top10 = q.orders.hybrid;
      return {
        id: q.id,
        text: q.text,
        relevantResumes: q.relevant,
        ndcg10: Object.fromEntries(METHODS.map((method) => [method, q.methods[method].ndcg10])),
        missedFromTop10: resumeIds.filter((id) => q.grades[id] >= RELEVANT && !top10.includes(id)).slice(0, 5).map(describe),
        wronglyInTop5: top10.slice(0, 5).filter((id) => q.grades[id] < RELEVANT).map(describe),
      };
    });

  return { metrics, byMethod, byKind: byKind(scorable), perQuery: perQuery.map(({ grades: _g, orders: _o, ...rest }) => rest), worstTen };
}

function byKind(scorable) {
  const out = {};
  for (const kind of ['description', 'skills']) {
    const qs = scorable.filter((q) => q.kind === kind);
    out[kind] = Object.fromEntries(METHODS.map((method) => [method, { queries: qs.length, ndcg10: m.mean(qs.map((q) => q.methods[method].ndcg10)), recall10: m.mean(qs.map((q) => q.methods[method].recall10)), mrr: m.mean(qs.map((q) => q.methods[method].mrr)) }]));
  }
  return out;
}

module.exports = { runRetrieval, METHODS };
