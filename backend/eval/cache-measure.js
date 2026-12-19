#!/usr/bin/env node
// Measures what the AI cache (src/ai/cache/aiCache.js) saves, before and after, on a seeded workload.
//
//   node eval/cache-measure.js [out.json]        (stub provider, in-memory stand-in for Redis; no network, no key)
//
// Workload: 300 resume-parse requests drawn with a skewed (repeat-heavy) seeded distribution from the 73 synthetic resumes. The skew is a
// stated ASSUMPTION about traffic (a few resumes are parsed again and again: retries, re-uploads, two tabs), not a measurement of real
// traffic, so the numbers below say what the cache does for THIS workload and no more.
// Arm A: every request calls the provider. Arm B: the same requests go through withCache (key = hash of the resume text).
// Counts (provider calls, tokens) are exact. Wall time on the stub is ~0 ms per call, so time is reported but is NOT a latency claim:
// a real-model latency needs a real provider key (docs/OWNER-TASKS.md).
process.env.MONGODB_URI ||= 'mongodb://measure.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'measure';
process.env.JWT_REFRESH_SECRET ||= 'measure';
process.env.LOG_LEVEL = 'error';
process.env.AI_PROVIDER = 'stub';
process.env.EMBEDDING_PROVIDER = 'stub';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createRng } = require('./lib/rng');

const { cacheConnection } = require('../src/config/redis');
const store = new Map();
cacheConnection.get = async (k) => store.get(k) ?? null;
cacheConnection.set = async (k, v) => { store.set(k, v); return 'OK'; };
cacheConnection.del = async (k) => store.delete(k);

const aiClient = require('../src/ai/client/aiClient');
const { withCache } = require('../src/ai/cache/aiCache');
const { structureResume } = require('../src/ai/services/resumeParser.service');

const resumes = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'resumes.json'), 'utf8'));
const REQUESTS = 300;

function workload() {
  const rng = createRng(20261220);
  // Weight i ~ 1/(i+1): the first resumes are asked for far more often than the last.
  const weights = resumes.map((_, i) => 1 / (i + 1));
  const total = weights.reduce((a, b) => a + b, 0);
  return Array.from({ length: REQUESTS }, () => {
    let r = rng.next() * total;
    for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return resumes[i]; }
    return resumes[resumes.length - 1];
  });
}
const keyOf = (text) => `parse:${crypto.createHash('sha256').update(text).digest('hex')}`;

async function arm(requests, cached) {
  store.clear();
  aiClient.resetStats();
  const started = performance.now();
  for (const r of requests) {
    if (cached) await withCache(keyOf(r.text), 3600, () => structureResume(r.text));
    else await structureResume(r.text);
  }
  const ms = performance.now() - started;
  const s = aiClient.getStats();
  return { requests: requests.length, providerCalls: s.calls, tokensIn: s.tokensIn, tokensOut: s.tokensOut, wallMsOnStub: Math.round(ms) };
}

(async () => {
  const requests = workload();
  const distinct = new Set(requests.map((r) => r.id)).size;
  const without = await arm(requests, false);
  const withIt = await arm(requests, true);
  const out = {
    measured: new Date().toISOString().slice(0, 10),
    provider: 'stub (in-memory stand-in for Redis)',
    workload: { requests: REQUESTS, distinctResumes: distinct, distribution: 'weight 1/(rank+1) over 73 synthetic resumes, seed 20261220 (an assumption, not production traffic)' },
    withoutCache: without,
    withCache: withIt,
    providerCallsAvoided: without.providerCalls - withIt.providerCalls,
    hitRate: Number(((without.providerCalls - withIt.providerCalls) / without.providerCalls).toFixed(4)),
    tokensAvoided: { in: without.tokensIn - withIt.tokensIn, out: without.tokensOut - withIt.tokensOut },
    note: 'Counts are exact; the stub reports no token usage, so tokens are 0 here. wallMsOnStub is not a latency claim: the stub answers in about a millisecond.',
  };
  const file = process.argv[2];
  if (file) fs.writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
  console.log(JSON.stringify(out, null, 2));
  process.exit(0);
})();
