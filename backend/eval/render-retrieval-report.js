#!/usr/bin/env node
// Turns a retrieval result file (eval/results/*.json, from `npm run eval -- --suites retrieval`)
// into the markdown tables of docs/RETRIEVAL_RESULTS.md, so the tables are generated from the
// run and never typed by hand.
//
//   node eval/render-retrieval-report.js ../docs/measurements/retrieval-<date>-<model>.json
const fs = require('node:fs');

const file = process.argv[2];
if (!file) {
  console.error('usage: node eval/render-retrieval-report.js <result.json>');
  process.exit(1);
}
const report = JSON.parse(fs.readFileSync(file, 'utf8'));
if (!report.retrieval) {
  console.error('that result file has no retrieval suite');
  process.exit(1);
}

const f = (x) => (typeof x === 'number' ? x.toFixed(3) : '–');
const row = (cells) => `| ${cells.join(' | ')} |`;
const head = (cells) => `${row(cells)}\n${row(cells.map(() => '---'))}`;
const { byMethod, byKind, worstTen, metrics } = report.retrieval;
const methods = Object.keys(byMethod);

const out = [];
out.push(`Run: ${report.meta.date} · embeddings: ${report.meta.embedding} (${report.meta.embedModel}) · ${metrics.scorableQueries} scored queries · ${metrics.chunks} chunks`);
out.push('');
out.push('### Ablation, all queries');
out.push('');
out.push(head(['method', 'nDCG@10', 'recall@5', 'recall@10', 'recall@20', 'MRR']));
for (const m of methods) out.push(row([m, f(byMethod[m].ndcg10), f(byMethod[m].recall5), f(byMethod[m].recall10), f(byMethod[m].recall20), f(byMethod[m].mrr)]));

for (const [kind, label] of [['description', 'full job description as the query'], ['skills', 'short "title: skills" line as the query']]) {
  out.push('');
  out.push(`### Ablation, ${label}`);
  out.push('');
  out.push(head(['method', 'nDCG@10', 'recall@10', 'MRR']));
  for (const m of methods) out.push(row([m, f(byKind[kind][m].ndcg10), f(byKind[kind][m].recall10), f(byKind[kind][m].mrr)]));
}

out.push('');
out.push('### The ten queries the hybrid ranker served worst');
out.push('');
out.push(head(['query', 'relevant', 'hybrid nDCG@10', 'bm25', 'embeddings', 'missed from top 10 (resume: archetype, grade)', 'wrongly in top 5 (resume: archetype, grade)']));
const list = (items) => (items.length ? items.map((r) => `${r.id}: ${r.archetype}, ${r.grade}`).join('; ') : '–');
for (const q of worstTen) {
  out.push(row([`${q.id}`, q.relevantResumes, f(q.ndcg10.hybrid), f(q.ndcg10.bm25), f(q.ndcg10.embeddings), list(q.missedFromTop10), list(q.wronglyInTop5)]));
}
console.log(out.join('\n'));
