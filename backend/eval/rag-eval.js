// npm run eval:rag  -> writes eval/results/rag-<embedding>.json and prints the table.
// Stub embedder by default (what CI runs). The dense/hybrid rows are NOT evidence under the stub.
const fs = require('fs');
const path = require('path');
process.env.MONGODB_URI ||= 'mongodb://eval.invalid/eval';
process.env.JWT_ACCESS_SECRET ||= 'eval';
process.env.JWT_REFRESH_SECRET ||= 'eval';
process.env.LOG_LEVEL ||= 'error';
process.env.AI_PROVIDER ||= 'stub';
process.env.EMBEDDING_PROVIDER ||= 'stub';
const aiClient = require('../src/ai/client/aiClient');
const { runRagEval } = require('./suites/ragEval');
const read = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', `${n}.json`), 'utf8'));
(async () => {
  const r = await runRagEval({ resumes: read('resumes'), jobs: read('jobs'), aiClient });
  const f = (x) => `${x.mean.toFixed(3)} [${x.lo.toFixed(3)}, ${x.hi.toFixed(3)}]`;
  console.log(`queries=${r.meta.queries} resumes=${r.meta.resumes} embedding=${process.env.EMBEDDING_PROVIDER}`);
  for (const [n, s] of Object.entries(r.summary)) console.log(n.padEnd(14), 'mrr', f(s.mrr), 'ndcg10', f(s.ndcg10), 'recall10', f(s.recall10));
  for (const cmp of r.comparisons.filter((x) => x.metric === 'ndcg10')) console.log(`vs bm25 ${cmp.variant.padEnd(14)} ndcg10 delta ${cmp.delta.toFixed(3)} [${cmp.lo.toFixed(3)}, ${cmp.hi.toFixed(3)}] -> ${cmp.verdict}`);
  const out = process.argv[2] || path.join(__dirname, 'results', `rag-${process.env.EMBEDDING_PROVIDER}.json`);
  fs.writeFileSync(out, JSON.stringify(r, null, 2));
})();
