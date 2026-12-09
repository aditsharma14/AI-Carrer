const { createRng } = require('../lib/rng');
const m = require('../lib/metrics');
const { chunkText } = require('../../src/ai/rag/chunking');
const { bm25Rank } = require('../../src/ai/rag/lexical');
const { reciprocalRankFusion } = require('../../src/ai/rag/fusion');
const { cosine } = require('../../src/ai/rag/vectorCodec');

// RAG evaluation (task 1): a labelled synthetic query set of >= 100 queries, recall@k, MRR and
// nDCG with seeded bootstrap intervals, and a paired comparison of variants against the baseline.
//
// Query set: for every job, QUERIES_PER_JOB queries, each naming 2-3 of the job's required skills
// (seeded sample, phrased as a recruiter would type them). Label: a resume is relevant to a query
// when its GOLD skill list (written by the dataset generator, independent of the resume text
// the rankers see) contains every queried skill. Queries with no relevant resume are dropped.
//
// Variants: bm25 (production lexical over chunks), dense (cosine, best chunk), hybrid (RRF),
// hybrid+rerank (a term-coverage reranker over the fused top 20), and bm25 at three chunk sizes.
// Baseline for every comparison: bm25 at the production chunk size (800 chars).
//
// Adoption rule: a variant is "adopted" only if the paired-bootstrap 95% interval of
// (variant - baseline) excludes zero on the improving side; otherwise "not shown".
// With the stub embedder, dense and hybrid carry no semantics: the CI run protects the plumbing
// and the lexical rows; semantic conclusions need a real embedder (see eval:real).
const QUERIES_PER_JOB = 9;
const K = [5, 10, 20];
const BOOTSTRAP_RESAMPLES = 2000;
const CHUNK_SIZES = [400, 800, 1600];
const PROD_CHUNK = 800;
const RERANK_DEPTH = 20;
const TEMPLATES = [
  (title, skills) => `${title}: ${skills.join(', ')}`,
  (title, skills) => `${skills.join(' ')} ${title}`,
  (title, skills) => `looking for someone with ${skills.join(' and ')}`,
];

const tokens = (s) => String(s).toLowerCase().match(/[a-z0-9.+#]+/g) || [];

function buildQueries(jobs, resumes, seed = 20261209) {
  const rng = createRng(seed);
  const out = [];
  for (const job of jobs) {
    for (let i = 0; i < QUERIES_PER_JOB; i++) {
      const n = Math.min(job.requiredSkills.length, i % 2 === 0 ? 2 : 3);
      const skills = rng.shuffle(job.requiredSkills).slice(0, n).sort();
      const relevant = new Set(resumes.filter((r) => skills.every((s) => r.gold.skills.includes(s))).map((r) => r.id));
      out.push({ id: `${job.id}:q${i}`, jobId: job.id, skills, text: TEMPLATES[i % TEMPLATES.length](job.title, skills), relevant });
    }
  }
  return out.filter((q) => q.relevant.size > 0);
}

const metricsFor = (orderedIds, relevant) => {
  const rels = orderedIds.map((id) => (relevant.has(id) ? 1 : 0));
  const out = { mrr: m.reciprocalRank(rels, 1), ndcg10: m.ndcg(rels, 10) };
  for (const k of K) out[`recall${k}`] = rels.slice(0, k).reduce((a, b) => a + b, 0) / relevant.size;
  return out;
};

// Seeded percentile bootstrap over queries. Paired when `b` is given (difference b - a).
function bootstrap(a, b, seed = 7) {
  const rng = createRng(seed);
  const n = a.length;
  const stat = (idx) => idx.reduce((s, i) => s + (b ? b[i] - a[i] : a[i]), 0) / n;
  const samples = [];
  for (let r = 0; r < BOOTSTRAP_RESAMPLES; r++) samples.push(stat(Array.from({ length: n }, () => rng.int(0, n - 1))));
  samples.sort((x, y) => x - y);
  return { mean: stat([...a.keys()]), lo: samples[Math.floor(0.025 * samples.length)], hi: samples[Math.ceil(0.975 * samples.length) - 1] };
}

// Reranker: reorders the top RERANK_DEPTH by the share of distinct query terms present in the
// whole resume text, keeping the fused rank as the tiebreaker. A deliberately simple, cheap
// baseline reranker; a cross-encoder would be the real-model slot.
function rerank(queryText, fusedIds, textById) {
  const q = [...new Set(tokens(queryText))];
  const head = fusedIds.slice(0, RERANK_DEPTH).map((id, rank) => {
    const t = new Set(tokens(textById.get(id)));
    return { id, rank, cover: q.filter((x) => t.has(x)).length / q.length };
  });
  head.sort((a, b) => b.cover - a.cover || a.rank - b.rank);
  return [...head.map((h) => h.id), ...fusedIds.slice(RERANK_DEPTH)];
}

const complete = (ids, all) => { const s = new Set(ids); return [...ids, ...all.filter((i) => !s.has(i)).sort()]; };
const bestPer = (scored, owner) => { const seen = new Set(); const out = []; for (const { id } of scored) { const o = owner.get(id); if (!seen.has(o)) { seen.add(o); out.push(o); } } return out; };

async function embedAll(ai, texts, inputType) {
  const out = [];
  for (let i = 0; i < texts.length; i += 32) out.push(...(await ai.embedMany(texts.slice(i, i + 32), { inputType })));
  return out;
}

async function runRagEval({ resumes, jobs, aiClient, seed }) {
  const ids = resumes.map((r) => r.id);
  const textById = new Map(resumes.map((r) => [r.id, r.text]));
  const queries = buildQueries(jobs, resumes, seed);
  const index = {};
  for (const size of CHUNK_SIZES) {
    const chunks = []; const owner = new Map();
    for (const r of resumes) chunkText(r.text, 'text', size).forEach((c, i) => { const id = `${r.id}:${i}`; chunks.push({ id, text: c.text }); owner.set(id, r.id); });
    index[size] = { chunks, owner };
  }
  const prod = index[PROD_CHUNK];
  const chunkVecs = await embedAll(aiClient, prod.chunks.map((c) => c.text), 'document');
  const queryVecs = await embedAll(aiClient, queries.map((q) => q.text), 'query');

  const names = ['bm25', 'dense', 'hybrid', 'hybrid+rerank', 'bm25@400', 'bm25@1600'];
  const per = Object.fromEntries(names.map((n) => [n, []]));
  queries.forEach((q, qi) => {
    const orders = {};
    const lex = (size) => bestPer(bm25Rank(q.text, index[size].chunks), index[size].owner);
    const lexical = lex(PROD_CHUNK);
    orders.bm25 = complete(lexical, ids);
    const sem = bestPer(prod.chunks.map((c, i) => ({ id: c.id, score: cosine(queryVecs[qi], chunkVecs[i]) })).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)), prod.owner);
    orders.dense = complete(sem, ids);
    orders.hybrid = complete(reciprocalRankFusion([lexical, sem]).map((f) => f.id), ids);
    orders['hybrid+rerank'] = rerank(q.text, orders.hybrid, textById);
    orders['bm25@400'] = complete(lex(400), ids);
    orders['bm25@1600'] = complete(lex(1600), ids);
    for (const n of names) per[n].push(metricsFor(orders[n], q.relevant));
  });

  const METRICS = ['mrr', 'ndcg10', 'recall5', 'recall10', 'recall20'];
  const col = (n, k) => per[n].map((x) => (x[k] === null ? 0 : x[k]));
  const summary = {};
  for (const n of names) {
    summary[n] = {};
    for (const k of METRICS) summary[n][k] = bootstrap(col(n, k));
  }
  const comparisons = [];
  for (const n of names.filter((x) => x !== 'bm25')) {
    for (const k of METRICS) {
      const d = bootstrap(col('bm25', k), col(n, k));
      comparisons.push({ variant: n, metric: k, delta: d.mean, lo: d.lo, hi: d.hi, verdict: d.lo > 0 ? 'adopt' : d.hi < 0 ? 'worse' : 'not shown' });
    }
  }
  return { meta: { queries: queries.length, jobs: jobs.length, resumes: resumes.length, resamples: BOOTSTRAP_RESAMPLES, baseline: 'bm25@800', labels: 'gold skills coverage (binary)' }, summary, comparisons };
}

module.exports = { runRagEval, buildQueries, bootstrap, rerank, QUERIES_PER_JOB };
