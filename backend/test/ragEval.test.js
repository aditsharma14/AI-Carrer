import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { runRagEval, buildQueries, bootstrap } = require('../eval/suites/ragEval');
const read = (n) => JSON.parse(fs.readFileSync(path.join(__dirname, '../eval/data', `${n}.json`), 'utf8'));
const resumes = read('resumes');
const jobs = read('jobs');
// Same shape as the stub embedder: carries no semantics.
const stubAi = { embedMany: async (texts) => texts.map((t) => [t.length % 7, t.length % 5, 1]) };

describe('RAG eval suite (task 1)', () => {
  it('has at least 100 labelled queries, every one with a relevant resume', () => {
    const qs = buildQueries(jobs, resumes);
    expect(qs.length).toBeGreaterThanOrEqual(100);
    expect(qs.every((q) => q.relevant.size > 0)).toBe(true);
  });

  it('is deterministic', async () => {
    const a = await runRagEval({ resumes, jobs, aiClient: stubAi });
    const b = await runRagEval({ resumes, jobs, aiClient: stubAi });
    expect(a).toEqual(b);
  }, 30_000);

  it('bootstrap interval contains its mean and excludes zero for a clear shift', () => {
    const a = Array.from({ length: 50 }, (_, i) => (i % 5) / 10);
    const b = a.map((x) => x + 0.2);
    const d = bootstrap(a, b);
    expect(d.lo).toBeLessThanOrEqual(d.mean);
    expect(d.hi).toBeGreaterThanOrEqual(d.mean);
    expect(d.lo).toBeGreaterThan(0);
    const same = bootstrap(a, a);
    expect(same.lo).toBe(0);
    expect(same.hi).toBe(0);
  });

  it('floors: lexical baseline stays strong; only a variant whose interval excludes zero is "adopt"', async () => {
    const r = await runRagEval({ resumes, jobs, aiClient: stubAi });
    expect(r.summary.bm25.ndcg10.mean).toBeGreaterThan(0.8); // measured 0.837 on 2026-12-09
    expect(r.summary.bm25.mrr.mean).toBeGreaterThan(0.85); // measured 0.890
    for (const c of r.comparisons) {
      if (c.verdict === 'adopt') expect(c.lo).toBeGreaterThan(0);
      if (c.verdict === 'not shown') expect(c.lo <= 0 && c.hi >= 0).toBe(true);
    }
  });
});
