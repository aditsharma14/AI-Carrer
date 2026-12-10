// Task 10: a DIFFERENTIAL golden. 500 seeded, generated inputs (not the curated fixtures) are run through the production
// JavaScript and the results recorded; ai_service/tests/parity/test_differential.py replays them through the Python ports.
// Run: node scripts/record-differential.js   (deterministic: same seed, same file)
const fs = require('node:fs');
const path = require('node:path');
const { tokenize, termSpans, coverage } = require('../src/ai/rag/lexical');
const { reciprocalRankFusion } = require('../src/ai/rag/fusion');
const { chunkText } = require('../src/ai/rag/chunking');
const { canonicalSkill } = require('../src/ai/skills/taxonomy');
const { embed } = require('../src/ai/client/providers/stubProvider');
const { maskResumeText } = require('../src/ai/privacy/maskAttributes');
const { createRng } = require('../eval/lib/rng');

const N = 500;
const SEED = 20261211;
const rng = createRng(SEED);
const WORDS = ['node.js', 'C++', 'C#', 'CI/CD', 'k8s', 'react', 'Python', 'senior', 'back-end', 'engineer', 'the', 'and', 'team', 'led', 'built', 'APIs', 'GraphQL', 'REST', 'aws', 'docker', 'Zürich', 'Ünïcode', 'É', 'naïve', 'x', 'a.b.c', 'v1.2.3', '3.14', '1,000', '5+', 'yrs', '.NET', 'e+f#', 'emoji😀', '😀', 'ALL', 'CAPS', 'Go', 'Rust', 'SQL', 'John Smith', 'Priya Patel', 'B.Tech', 'University', 'Class of 2019', 'graduated 2015', 'john@example.com', '+1 (555) 123-4567', 'Male', 'she/her'];
const SEPS = [' ', ' ', ' ', ', ', '; ', '\n', '\n\n', '\t', '\r\n', ' - ', ' (', ') ', '. ', '! ', '? ', ': ', '/', ' | '];
const text = (maxWords) => {
  let s = '';
  const n = rng.int(0, maxWords);
  for (let i = 0; i < n; i++) s += rng.pick(WORDS) + rng.pick(SEPS);
  return rng.chance(0.2) ? s.trim() : s;
};
const longText = () => Array.from({ length: rng.int(20, 400) }, () => text(12)).join(rng.pick(['\n\n', '\n', '. ']));

const NAMES = ['John Smith', 'Priya Patel', 'Zoë Müller', 'Wei Chen'];
(async () => {
const cases = [];
for (let i = 0; i < N; i++) {
  const t = text(30);
  const q = text(6);
  const terms = tokenize(q);
  const long = i % 10 === 0 ? longText() : t;
  const skillIn = rng.pick(WORDS);
  const maskIn = `${rng.pick(NAMES)}\n${t}\n${rng.pick(['Class of 2019', 'graduated 2015', 'BSc 2011', ''])}`;
  const rankings = Array.from({ length: rng.int(1, 4) }, () => rng.shuffle(['a', 'b', 'c', 'd', 'e', 'f', 'g']).slice(0, rng.int(0, 7)));
  cases.push({
    text: t,
    query: q,
    tokens: tokenize(t),
    coverage: coverage(terms, t),
    spans: termSpans(t, terms, 5),
    long,
    chunks: chunkText(long, 'text'),
    skillIn,
    skill: canonicalSkill(skillIn),
    maskIn,
    masked: maskResumeText(maskIn),
    vector: await embed(t),
    rankings,
    fused: reciprocalRankFusion(rankings),
  });
}
const out = path.join(__dirname, '..', '..', 'ai_service', 'tests', 'goldens', 'differential.golden.json');
fs.writeFileSync(out, `${JSON.stringify({ golden: 'differential', seed: SEED, count: N, cases })}\n`);
console.log(`wrote ${out} (${cases.length} cases)`);
})();
