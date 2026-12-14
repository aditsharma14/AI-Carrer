// D5 before/after: the previous tokenizer (matchAll) kept here as the REFERENCE, against the current one, in one process.
//   node scripts/perf-tokenize.js          prints both timings and the ratio; exits 1 if the new one is not at least MIN_SPEEDUP times faster
// CI-runner and laptop numbers, not production numbers; the gate is coarse on purpose (a shared runner is noisy).
for (const k of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || 'bench-placeholder';
const { tokenize } = require('../src/ai/rag/lexical');
const { createRng } = require('../eval/lib/rng');

// --measure: print the ratio and never fail on speed (used to collect CI-runner measurements). Without it, the ratio must reach MIN_SPEEDUP.
// MIN_SPEEDUP is calibrated from repeated CI-runner measurements (docs/PERF_CASE_STUDY.md); the equivalence test is the hard gate on behaviour.
const MEASURE = process.argv.includes('--measure');
// 1.05 = the lowest ratio seen on a CI runner (1.11x, one earlier run) minus a 0.06 margin; the five calibration runs measured 1.19 to 1.22 (docs/PERF_CASE_STUDY.md).
const MIN_SPEEDUP = 1.05;
const STOPWORDS = new Set(('a an and are as at be but by for from has have in into is it its of on or our that the their this to was were will with you your we they he she not no can able job role work working experience years year team strong good using use used').split(/\s+/));
const TOKEN = /[a-z0-9][a-z0-9+#]*(?:[./][a-z0-9+#]+)*[+#]*/g;
function tokenizeReference(text) {
  const out = [];
  for (const match of String(text || '').toLowerCase().matchAll(TOKEN)) {
    const token = match[0];
    if (token.length < 2 && !/^[a-z]$/.test(token)) continue;
    if (STOPWORDS.has(token)) continue;
    out.push(token);
  }
  return out;
}

const rng = createRng(7);
const WORDS = ['node', 'react', 'python', 'senior', 'engineer', 'built', 'apis', 'team', 'led', 'aws', 'docker', 'sql', 'graphql', 'rest', 'go', 'C++', 'node.js', 'ci/cd', 'the', 'a', 'and', 'x'];
const text = Array.from({ length: 200 }, () => Array.from({ length: 12 }, () => rng.pick(WORDS)).join(' ')).join('. ');

function perCall(fn) {
  fn(text);
  let best = Infinity;
  for (let r = 0; r < 9; r++) {
    const s = process.hrtime.bigint();
    for (let i = 0; i < 200; i++) fn(text);
    best = Math.min(best, Number(process.hrtime.bigint() - s) / 1e6 / 200);
  }
  return best;
}

if (require.main === module) {
  const before = perCall(tokenizeReference);
  const after = perCall(tokenize);
  const ratio = before / after;
  console.log(`tokenize 200 sentences: before ${before.toFixed(4)} ms/call, after ${after.toFixed(4)} ms/call, ${ratio.toFixed(2)}x (${process.platform}, node ${process.version}; local numbers)`);
  if (!MEASURE && ratio < MIN_SPEEDUP) { console.error(`the new tokenizer is not at least ${MIN_SPEEDUP}x faster`); process.exit(1); }
}
module.exports = { tokenizeReference };
