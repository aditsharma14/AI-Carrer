// Micro-benchmarks of the hot pure functions, with a regression gate. LOCAL/CI-RUNNER numbers, not production numbers.
//   node scripts/bench.js            print results
//   node scripts/bench.js --check    fail if a case is >TOL x slower than bench/baseline.json, or a scaling case is worse than linear
//   node scripts/bench.js --write    rewrite bench/baseline.json (only after a deliberate, explained change)
// A shared CI runner is noisy, so the gate is deliberately coarse: it catches an accidental O(n^2) or a 4x slowdown, not a 10% drift.
// Each time is divided by a calibration loop timed in the same process, which removes most of the machine-speed difference.
// Placeholders so the config loads; nothing here connects to anything.
for (const k of ['MONGODB_URI', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) process.env[k] = process.env[k] || 'bench-placeholder';
const fs = require('node:fs');
const path = require('node:path');
const { tokenize, bm25Rank } = require('../src/ai/rag/lexical');
const { chunkText } = require('../src/ai/rag/chunking');
const { reciprocalRankFusion } = require('../src/ai/rag/fusion');
const { maskResumeText } = require('../src/ai/privacy/maskAttributes');
const { cosineSimilarity } = require('../src/ai/rag/embeddings');
const { createRng } = require('../eval/lib/rng');

const BASELINE = path.join(__dirname, '..', 'bench', 'baseline.json');
const TOL = 4; // a case may be this many times slower than baseline (normalised) before the gate fails
const SCALE_LIMIT = 10; // 4x the input may cost at most this many times the time (linear = 4; quadratic = 16)

const rng = createRng(7);
const WORDS = ['node', 'react', 'python', 'senior', 'engineer', 'built', 'apis', 'team', 'led', 'aws', 'docker', 'sql', 'graphql', 'rest', 'go'];
const sentence = (n) => Array.from({ length: n }, () => rng.pick(WORDS)).join(' ');
const para = (n) => Array.from({ length: n }, () => sentence(12)).join('. ');
const docs = (n) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, text: para(8) }));
const vec = () => Array.from({ length: 64 }, () => rng.next());

const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
function time(fn, reps = 7) {
  fn(); // warm up
  const t = [];
  for (let i = 0; i < reps; i++) {
    const s = process.hrtime.bigint();
    fn();
    t.push(Number(process.hrtime.bigint() - s) / 1e6);
  }
  return median(t);
}
const calibration = time(() => {
  let x = 0;
  for (let i = 0; i < 5e6; i++) x = (x + i * 2654435761) % 1000003;
  return x;
});

const text200 = para(200);
const paragraphs200 = Array.from({ length: 200 }, () => sentence(40)).join('\n\n');
const rep = (n, fn) => () => {
  for (let i = 0; i < n; i++) fn();
}; // each case runs long enough (a few ms) for the timer to mean something
const d100 = docs(100);
const d400 = docs(400);
const ranks = Array.from({ length: 4 }, () => rng.shuffle(Array.from({ length: 500 }, (_, i) => `d${i}`)));
const a = vec();
const b = vec();
const resume = `Priya Patel\n${para(60)}\nClass of 2019`;

const CASES = {
  'tokenize 200 sentences x20': rep(20, () => tokenize(text200)),
  'chunkText 200 paragraphs x50': rep(50, () => chunkText(paragraphs200)),
  'bm25Rank 100 docs': () => bm25Rank('senior node engineer apis', d100),
  'rrf 4 lists x 500, x20': rep(20, () => reciprocalRankFusion(ranks)),
  'maskResumeText 60 sentences x10': rep(10, () => maskResumeText(resume)),
  'cosine 64-d x 20000': () => {
    for (let i = 0; i < 20000; i++) cosineSimilarity(a, b);
  },
};
const SCALING = {
  'bm25Rank scales with documents (100 -> 400)': [() => bm25Rank('senior node engineer apis', d100), () => bm25Rank('senior node engineer apis', d400)],
  'tokenize scales with text (50 -> 200 paragraphs)': [() => tokenize(para(50)), () => tokenize(text200)],
};

const results = {};
for (const [name, fn] of Object.entries(CASES)) results[name] = { ms: time(fn), normalised: time(fn) / calibration };
const scaling = {};
for (const [name, [small, big]] of Object.entries(SCALING)) scaling[name] = time(big) / time(small);

console.log(`calibration ${calibration.toFixed(1)} ms (node ${process.version}, ${process.platform}); local numbers, not production`);
for (const [n, r] of Object.entries(results)) console.log(`${n.padEnd(38)} ${r.ms.toFixed(2).padStart(8)} ms   x${r.normalised.toFixed(4)} of calibration`);
for (const [n, r] of Object.entries(scaling)) console.log(`${n.padEnd(52)} 4x input = ${r.toFixed(1)}x time`);

if (process.argv.includes('--write')) {
  fs.writeFileSync(BASELINE, `${JSON.stringify({ note: 'normalised = case ms / calibration ms; written by scripts/bench.js --write; local numbers', cases: Object.fromEntries(Object.entries(results).map(([n, r]) => [n, Number(r.normalised.toFixed(5))])) }, null, 2)}\n`);
  console.log('baseline written');
}
if (process.argv.includes('--check')) {
  const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8')).cases;
  const bad = [];
  for (const [n, r] of Object.entries(results)) {
    if (!(n in base)) bad.push(`${n}: not in the baseline`);
    else if (r.normalised > base[n] * TOL) bad.push(`${n}: ${(r.normalised / base[n]).toFixed(1)}x the baseline (limit ${TOL}x)`);
  }
  for (const [n, r] of Object.entries(scaling)) if (r > SCALE_LIMIT) bad.push(`${n}: 4x input cost ${r.toFixed(1)}x (limit ${SCALE_LIMIT}x)`);
  if (bad.length) {
    console.error(`BENCH REGRESSION\n${bad.join('\n')}`);
    process.exit(1);
  }
  console.log('bench gate ok');
}
