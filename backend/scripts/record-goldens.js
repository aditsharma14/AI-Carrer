#!/usr/bin/env node
// Records GOLDEN outputs of the JavaScript implementations that the Python AI service ports (docs/adr/0013, step 1 of
// the strangler method). Inputs are the synthetic evaluation data plus hand-written edge cases; outputs are exactly what
// the production JavaScript returns. The Python parity tests (ai_service/tests/parity) recompute everything and compare.
//
//   node scripts/record-goldens.js          rewrites ai_service/tests/goldens/*.golden.json
//
// Deterministic: no clock, no randomness beyond the seeded PRNG, sorted keys. Re-running on unchanged code rewrites
// identical bytes, so a diff in git means a JavaScript behaviour change (and a deliberate golden update).
process.env.MONGODB_URI ||= 'mongodb://goldens.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'goldens';
process.env.JWT_REFRESH_SECRET ||= 'goldens';
process.env.LOG_LEVEL ||= 'error';
process.env.EMBEDDING_PROVIDER = 'stub';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const OUT = path.join(__dirname, '..', '..', 'ai_service', 'tests', 'goldens');
const DATA = path.join(__dirname, '..', 'eval', 'data');
const readData = (name) => JSON.parse(fs.readFileSync(path.join(DATA, `${name}.json`), 'utf8'));

const { tokenize, termSpans, bm25Rank, coverage } = require('../src/ai/rag/lexical');
const { reciprocalRankFusion } = require('../src/ai/rag/fusion');
const { chunkText, chunkResume, chunkResumeVersion, chunkJob } = require('../src/ai/rag/chunking');
const { baselines } = require('../eval/lib/baselines');
const { SKILLS, canonicalSkill } = require('../src/ai/skills/taxonomy');
const { embed } = require('../src/ai/client/providers/stubProvider');
const { cosine } = require('../src/ai/rag/vectorCodec');
const { cosineSimilarity } = require('../src/ai/rag/embeddings');
const { semanticScore, scoreJobsLocal, keywordScoreFromText } = require('../src/modules/retrieval/seekerMatching');
const { rankHybridLocal } = require('../src/modules/retrieval/hybridRank');
const { diffSkills } = require('../src/ai/services/jobMatcher.service');
const { calibrateScore, resetCalibrationCache } = require('../src/ai/calibration/calibrate');
const { createRng } = require('../eval/lib/rng');
const { maskResumeText, maskStructuredData, maskResumeVersion } = require('../src/ai/privacy/maskAttributes');

const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const dataVersion = crypto.createHash('sha256').update(['resumes', 'jobs', 'relevance'].map((n) => fs.readFileSync(path.join(DATA, `${n}.json`))).reduce((a, b) => Buffer.concat([a, b]))).digest('hex').slice(0, 12);

function write(name, body) {
  fs.mkdirSync(OUT, { recursive: true });
  const doc = { golden: name, source: 'backend (JavaScript, recorded by scripts/record-goldens.js)', dataVersion, ...body };
  fs.writeFileSync(path.join(OUT, `${name}.golden.json`), `${JSON.stringify(sortKeys(doc))}\n`);
  console.log(`wrote ${name}.golden.json`);
}

const resumes = readData('resumes');
const jobs = readData('jobs');
const EDGE_TEXTS = [
  '', '   ', 'Node.js, C++, C#, CI/CD and k8s', 'ci/cd, ci/cd.', 'a b c d e f g', 'I used the Node.js stack with strong experience at the team',
  'Zürich Ünïcode É skills: Go, Rust', 'emoji 😀 token 😀 node.js', 'x'.repeat(50), 'C#++ .NET a.b.c/d e+f#', 'ALL CAPS REACT AND REACT', 'tab\tseparated\nlines\r\nhere',
  'senior-level back-end engineer (5+ yrs) – API/REST; GraphQL!', 'v1.2.3 release_notes 3.14 1,000',
];

// ---------------------------------------------------------------- lexical
const chunks = [];
for (const r of resumes) chunkText(r.text, 'text').forEach((c, i) => chunks.push({ id: `${r.id}:${i}`, text: c.text }));
const queries = jobs.flatMap((j) => [
  { id: `${j.id}:description`, text: j.description },
  { id: `${j.id}:skills`, text: `${j.title}: ${j.requiredSkills.join(', ')}` },
]);
const edgeQueries = [{ id: 'edge:empty', text: '' }, { id: 'edge:stopwords', text: 'the and of to' }, { id: 'edge:dup', text: 'react react REACT node.js' }, { id: 'edge:none', text: 'zzzqqq' }, { id: 'edge:cpp', text: 'c++ c# ci/cd' }];
const smallDocs = [{ id: 'b', text: 'node node node' }, { id: 'a', text: 'node' }, { id: 'c', text: 'react' }, { id: 'd', text: '' }, { id: 'e', text: 'node react' }];
write('lexical', {
  tokenize: EDGE_TEXTS.concat(resumes.slice(0, 12).map((r) => r.text), jobs.map((j) => j.description)).map((t) => ({ input: t, tokens: tokenize(t) })),
  tokenizeNull: [tokenize(null), tokenize(undefined)],
  coverage: [
    ...jobs.map((j) => ({ terms: tokenize(`${j.title} ${j.description}`), text: resumes[0].text, value: coverage(tokenize(`${j.title} ${j.description}`), resumes[0].text) })),
    { terms: [], text: 'x', value: coverage([], 'x') },
    { terms: ['node.js', 'node.js', 'go'], text: 'I write node.js', value: coverage(['node.js', 'node.js', 'go'], 'I write node.js') },
  ],
  termSpans: EDGE_TEXTS.map((t) => ({ text: t, terms: ['node.js', 'c++', 'react', 'token', 'go'], max: 5, spans: termSpans(t, ['node.js', 'c++', 'react', 'token', 'go'], 5) })).concat(
    [{ text: 'react react react react react react', terms: ['react'], max: 2, spans: termSpans('react react react react react react', ['react'], 2) }]
  ),
  bm25Corpus: { docs: chunks.length, queries: queries.concat(edgeQueries).map((q) => ({ id: q.id, text: q.text, ranked: bm25Rank(q.text, chunks).map((r) => [r.id, r.score]) })) },
  bm25Small: smallDocs && ['node', 'node react', 'react', 'missing', ''].map((q) => ({ query: q, docs: smallDocs, ranked: bm25Rank(q, smallDocs).map((r) => [r.id, r.score]) })),
  bm25Empty: [bm25Rank('node', []).length, bm25Rank('', smallDocs).length],
});

// ---------------------------------------------------------------- fusion
const rng = createRng(20261205);
const ids = Array.from({ length: 40 }, (_, i) => `id${String(i).padStart(2, '0')}`);
const randomRankings = Array.from({ length: 25 }, () => {
  const lists = 1 + rng.int(0, 2);
  return Array.from({ length: lists }, () => rng.shuffle(ids).slice(0, rng.int(0, 25)));
});
const fuseCase = (rankings, k) => ({ rankings, k: k ?? null, fused: (k === undefined ? reciprocalRankFusion(rankings) : reciprocalRankFusion(rankings, k)).map((f) => ({ id: f.id, score: f.score, ranks: f.ranks })) });
write('fusion', {
  cases: [
    ...randomRankings.map((r) => fuseCase(r)),
    fuseCase([[], []]), fuseCase([['a', 'b'], ['b', 'a']]), fuseCase([['a', 'b', 'c'], ['c', 'b', 'a']], 10), fuseCase([['x'], ['y'], ['z']]), fuseCase([['b', 'a'], ['a', 'b']], 1),
  ],
});

// -------------------------------------------------------------- chunking
const jobObjects = jobs.map((j) => ({ title: j.title, description: j.description, requirements: { skills: j.requiredSkills } }));
const longPara = `${'word '.repeat(200)}\n\n${'sentence about react. '.repeat(100)}\n\n${'😀'.repeat(900)}`;
const textCases = [...EDGE_TEXTS, null, undefined, 'one\n\ntwo\n\n\n\nthree', `${'p'.repeat(790)}\n\n${'q'.repeat(30)}`, `${'z'.repeat(2000)}`, longPara, '  \n\n  \n\n', 'first\r\n\r\nsecond\r\n\r\nthird'];
const structuredCases = [
  {}, { summary: 'S' }, { skills: ['a', 'b'] }, { skills: [] },
  { summary: 'Sum', skills: ['Node.js', 'React'], experience: [{ title: 'Dev', company: 'Acme', startDate: '2020', endDate: '2022', description: 'Built things' }, { title: 'Lead', company: 'Beta', startDate: '2022' }], education: [{ degree: 'BSc', school: 'Uni', year: 2019 }, { degree: 'MSc', school: 'Uni2' }] },
  { experience: [{ title: 'No company' }] }, { summary: '' },
];
// The masking step (R-33): the Python port must produce the same text for every input, flag ON.
const keepCases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'maskingKeepCases.json'), 'utf8'));
const maskingTexts = [...JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'maskingCases.json'), 'utf8')), ...resumes.map((r) => r.text), ...(({ masked, untouched }) => [...masked, ...untouched].map((c) => c.input))(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'maskingWiderCases.json'), 'utf8'))), ...require('../eval/lib/maskingAdversarial').cases.map((c) => c.text), ...(({ masked, untouched }) => [...masked, ...untouched].map((c) => c.input))(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'maskingRound2Cases.json'), 'utf8'))), ...require('../eval/heldout/maskingHeldOut').items.map((i) => i.text), ...keepCases.untouched, ...keepCases.masked.map((c) => c.input), ...require('../eval/heldout/achievementLines'), ...(({ masked, untouched }) => [...masked, ...untouched].map((c) => c.input))(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'maskingContactCases.json'), 'utf8')))];
const maskingVersions = [
  { rawText: 'Sahil Reddy\nChef\nBCA, Summit University (2020)', structuredData: { skills: ['Java'], education: [{ school: 'Summit University', degree: 'BCA (2020)', year: '2020' }], experience: [{ title: 'Chef', company: 'Acme', startDate: '2019', endDate: '2021' }] } },
  { rawText: null, structuredData: { summary: 'S', education: [{ degree: 'BSc', school: 'Uni', year: 2019 }, { degree: 'MSc', school: 'Uni2' }] } },
  { rawText: 'Dev Reddy\nQA', structuredData: {} }, {},
  // audit round 2, M1: contact details and the name inside the free-text structured fields
  { rawText: null, structuredData: { summary: 'Priya Natarajan, data engineer. Write to priya.natarajan@example.org or call +44 7700 900123. I live at 17 Elm Grove Road, Leeds.', skills: ['Python', 'contact: priya.natarajan@example.org'], experience: [{ title: 'Data Engineer', company: 'Reddy Foods', startDate: '2017-07', endDate: '2020-01', description: 'Reference: Priya Natarajan, (212) 555-0187, https://www.linkedin.com/in/priya-natarajan-synth' }], education: [{ school: 'University of Leeds', degree: 'BSc (class of 2016)', year: '2016' }] } },
  // closing pass, item 3: phones in skills, titles, schools and degrees, the name in a degree, the employer unchanged
  { rawText: null, structuredData: { skills: ['Python', 'call +44 7700 900123', 'ISO 27001'], experience: [{ title: 'Engineer, mobile 9876543210', company: 'Reddy Foods 9876543210', startDate: '2020-02', endDate: '2024-06', description: '' }], education: [{ school: 'Leeds University (212) 555-0187', degree: 'BSc Priya Natarajan (class of 2016)', year: '2016' }] } },
  { rawText: 'Priya Natarajan\nData engineer', structuredData: { summary: 'Priya Natarajan builds pipelines.\nMobile 9876543210', skills: ['SQL'], experience: [], education: [] } },
];
const maskingNames = ['Priya Natarajan'];
write('masking', {
  texts: maskingTexts.map((t) => ({ input: t, masked: maskResumeText(t, { enabled: true }) })),
  structured: maskingVersions.map((v) => ({ input: v.structuredData ?? null, masked: maskStructuredData(v.structuredData, { enabled: true }) })),
  versions: maskingVersions.map((v) => ({ input: v, masked: maskResumeVersion(v, { enabled: true }), chunks: chunkResumeVersion(v) })),
  withNames: maskingVersions.map((v) => ({ input: v, names: maskingNames, masked: maskResumeVersion(v, { enabled: true, names: maskingNames }), chunks: chunkResumeVersion(v, { names: maskingNames }) })),
  textsWithNames: ['Dear team, Priya Natarajan here. Reach priya@example.org', 'PRIYA NATARAJAN signed', 'Priya alone'].map((t) => ({ input: t, names: maskingNames, masked: maskResumeText(t, { enabled: true, names: maskingNames }) })),
});

write('chunking', {
  chunkText: textCases.map((t) => ({ input: t ?? null, isUndefined: t === undefined, chunks: chunkText(t, 'text') })),
  chunkResume: structuredCases.map((s) => ({ input: s, chunks: chunkResume(s) })),
  chunkResumeVersion: [
    ...structuredCases.map((s) => ({ input: { structuredData: s, rawText: 'raw one\n\nraw two' }, chunks: chunkResumeVersion({ structuredData: s, rawText: 'raw one\n\nraw two' }) })),
    { input: null, chunks: chunkResumeVersion(null) }, { input: {}, chunks: chunkResumeVersion({}) },
  ],
  chunkJob: [
    ...jobObjects.map((j) => ({ input: j, chunks: chunkJob(j) })),
    { input: { title: 'T' }, chunks: chunkJob({ title: 'T' }) }, { input: { title: '', description: 'D', requirements: { skills: [] } }, chunks: chunkJob({ title: '', description: 'D', requirements: { skills: [] } }) },
  ],
  resumeChunkCounts: Object.fromEntries(resumes.map((r) => [r.id, chunkText(r.text, 'text').map((c) => c.text.length)])),
});

// ---------------------------------------------------------------- tfidf
write('tfidf', {
  jobs: Object.fromEntries(jobs.map((j) => [j.id, baselines.tfidf(j, resumes)])),
  skillsQueries: Object.fromEntries(jobs.map((j) => [j.id, baselines.tfidf({ ...j, description: `${j.title}: ${j.requiredSkills.join(', ')}` }, resumes)])),
  edge: { empty: baselines.tfidf({ description: '' }, [{ id: 'x', text: '' }, { id: 'y', text: 'node' }]), same: baselines.tfidf({ description: 'node react' }, [{ id: 'x', text: 'node react' }]) },
});

// -------------------------------------------------------------- taxonomy
// The vocabulary is DATA shared with the Python service: it is exported next to the code that uses it, and the golden
// records canonicalSkill's output for every alias, every canonical name and some strings the taxonomy does not know.
fs.writeFileSync(path.join(__dirname, '..', '..', 'ai_service', 'src', 'ai_service', 'capabilities', 'skills_taxonomy.json'), `${JSON.stringify(sortKeys(SKILLS), null, 1)}
`);
const taxonomyInputs = [...Object.keys(SKILLS), ...Object.values(SKILLS).flat(), 'Mystery Tool', 'c++', 'C#', '', '  ', 'NODE.JS', 'node js', 'React Native', '.NET', 'Ünï', 'a-b_c'];
write('taxonomy', { canonical: taxonomyInputs.map((name) => ({ input: name, canonical: canonicalSkill(name) })), keywordBaseline: Object.fromEntries(jobs.map((j) => [j.id, baselines.keyword(j, resumes)])) });

// --------------------------------------------------------- stub embedding
(async () => {
  const embedTexts = EDGE_TEXTS.concat(chunks.slice(0, 60).map((c) => c.text));
  const vectors = await Promise.all(embedTexts.map((t) => embed(t)));
  write('stub_embedding', { vectors: embedTexts.map((t, i) => ({ input: t, vector: vectors[i] })) });

  // ----------------------------------------------------------- scoring
  const rngV = createRng(77);
  const randVec = (n) => Array.from({ length: n }, () => rngV.next() * 2 - 1);
  const vectorPairs = [
    ...Array.from({ length: 20 }, () => [randVec(8), randVec(8)]),
    [[0, 0, 0], [1, 2, 3]], [[1, 2, 3], [0, 0, 0]], [[1, 2, 3], [1, 2]], [[1, 2], [1, 2, 3]], [[1, 0], [-1, 0]], [[1e-200, 1e-200], [1e-200, 1e-200]], [[], []],
  ];
  const cosines = vectorPairs.map(([a, b]) => ({ a, b, cosine: cosine(a, b), cosineSimilarity: Number.isNaN(cosineSimilarity(a, b)) ? 'NaN' : cosineSimilarity(a, b) }));

  const semantic = [];
  const resumeVec = new Map();
  const jobVec = new Map();
  for (const r of resumes) resumeVec.set(r.id, await Promise.all(chunkText(r.text, 'text').map((c) => embed(c.text))));
  for (const j of jobs) jobVec.set(j.id, await Promise.all(chunkJob({ title: j.title, description: j.description, requirements: { skills: j.requiredSkills } }).map((c) => embed(c.text))));
  const wholeResume = new Map();
  for (const r of resumes) wholeResume.set(r.id, await embed(r.text));
  const wholeJob = new Map();
  for (const j of jobs) wholeJob.set(j.id, await embed(j.description));
  const pairs = [];
  for (const j of jobs) {
    for (const r of resumes) {
      semantic.push([j.id, r.id, semanticScore(jobVec.get(j.id), resumeVec.get(r.id))]);
      pairs.push([j.id, r.id, Math.round(cosineSimilarity(wholeJob.get(j.id), wholeResume.get(r.id)) * 100)]);
    }
  }
  const synthSemantic = [
    { jobVectors: [[1, 0]], resumeVectors: [[1, 0]], score: semanticScore([[1, 0]], [[1, 0]]) },
    { jobVectors: [[1, 0]], resumeVectors: [[-1, 0]], score: semanticScore([[1, 0]], [[-1, 0]]) },
    { jobVectors: [[1, 0], [0, 1]], resumeVectors: [[1, 1]], score: semanticScore([[1, 0], [0, 1]], [[1, 1]]) },
    { jobVectors: [[0.5, 0.5]], resumeVectors: [[0.5, 0.4999], [0.1, 0.9]], score: semanticScore([[0.5, 0.5]], [[0.5, 0.4999], [0.1, 0.9]]) },
  ];
  // Math.round on exact halves: 0.125 * 100 = 12.5 -> 13 (JavaScript rounds halves up; Python's round() would give 12)
  const roundHalves = [0.005, 0.015, 0.125, 0.135, 0.235, 0.5, 0.625, 0.995].map((s) => ({ similarity: s, rounded: Math.round(s * 100) }));
  const kw = (title, description, resume, matched, gaps) => ({ title, description, resume, matched, gaps, score: keywordScoreFromText({ title, description }, resume, new Array(matched), new Array(gaps)) });
  const keyword = [
    kw('Backend Engineer', 'Build node.js APIs', 'I build node.js APIs and react apps', 2, 1), kw('Backend Engineer', 'Build node.js APIs', 'I build node.js APIs and react apps', 0, 0),
    kw('Data Scientist', null, 'python pandas', 0, 0), kw('X', '', '', 1, 2), kw('Senior Node.js Developer', 'We use node.js, react and docker daily', 'node.js and docker', 0, 0), kw('Go', 'golang services', 'GO golang', 0, 0),
  ];
  write('scoring', { cosines, semanticPairs: semantic, pairwisePairs: pairs, synthSemantic, roundHalves, keyword });

  // ------------------------------------------------------------ skills
  const skillPairs = [];
  for (const j of jobs) for (const r of resumes) skillPairs.push([j.id, r.id, diffSkills(r.gold.skills, j.requiredSkills)]);
  const skillEdge = [
    [['Node.js', 'react', 'PostgreSQL'], ['NodeJS', 'React', 'Docker', 'postgre-sql']], [[], ['Go']], [['Go'], []], [['C++', 'c#'], ['C', 'C#', 'c++']], [['Ünï'], ['n']], [['é'], ['e']], [['!!!'], ['???']],
    [['a', 'A', 'a.'], ['A', 'a', 'a!']], [['Vue.js'], ['vue', 'VueJS', 'Vue js']],
  ].map(([resume, job]) => ({ resumeSkills: resume, jobSkills: job, result: diffSkills(resume, job) }));
  write('skills', { pairs: skillPairs, edge: skillEdge });

  // ------------------------------------------------------ calibration
  const committed = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'ai', 'calibration', 'match-calibration.json'), 'utf8'));
  const env = require('../src/config/env');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'goldens-'));
  const withEmbedding = (doc) => ({ ...doc, embedding: { provider: env.ai.embeddingProvider, model: env.ai.embeddingModel } });
  const synthPlatt = { method: 'platt', params: { a: 0.08, b: -4.2 } };
  const synthPlattSteep = { method: 'platt', params: { a: 5, b: -300 } };
  const synthIso = { method: 'isotonic', params: { x: [0, 20, 40, 40, 70, 100], y: [0.02, 0.1, 0.3, 0.35, 0.8, 0.99] } };
  const synthIsoOne = { method: 'isotonic', params: { x: [50], y: [0.5] } };
  const models = { committedSemantic: committed.models.semantic, committedPairwise: committed.models.pairwise, synthPlatt, synthPlattSteep, synthIso, synthIsoOne };
  const grid = [...Array.from({ length: 101 }, (_, i) => i), -5, -0.5, 0.5, 12.5, 33.333, 99.5, 100.4, 120, 1e6, -1e6];
  const out = {};
  for (const [name, model] of Object.entries(models)) {
    const file = path.join(tmp, `${name}.json`);
    fs.writeFileSync(file, JSON.stringify(withEmbedding({ schemaVersion: 1, generatedAt: 'x', dataVersion: 'x', models: { semantic: { method: model.method, params: model.params } } })));
    resetCalibrationCache();
    out[name] = { method: model.method, params: model.params, points: grid.map((raw) => [raw, calibrateScore(raw, { kind: 'semantic', file }).score]) };
  }
  write('calibration', { grid: grid.length, models: out });
  // ------------------------------------------------ contract examples
  const ex = (name, request, response) => ({ name, request, response });
  const scoreReq = (over) => ({ resumeSkills: ['Node.js', 'React'], resumeText: 'Node.js and React developer, docker daily', resumeVectors: [[1, 0, 0], [0, 1, 0]], jobs: [], ...over });
  const job = (id, over) => ({ id, title: 'Backend Engineer', description: 'Build node.js APIs with docker', skills: ['NodeJS', 'Docker'], vectors: [[1, 0, 0]], ...over });
  const scoreCases = [
    scoreReq({ jobs: [job('j1'), job('j2', { vectors: [[0.6, 0.8, 0]] }), job('j3', { vectors: [] }), job('j4', { vectors: [], skills: [], title: 'Docker Engineer', description: null })] }),
    scoreReq({ resumeVectors: [], jobs: [job('j1'), job('j2', { skills: ['React'] })] }),
    scoreReq({ jobs: [] }),
    scoreReq({ jobs: [job('half', { vectors: [[0.125, 0.99215, 0]] })] }),
  ];
  const exampleDir = path.join(__dirname, '..', '..', 'ai_service', 'contracts', 'examples');
  fs.writeFileSync(path.join(exampleDir, 'match.scoreJobs.json'), `${JSON.stringify(sortKeys({
    endpoint: 'POST /v1/match/score-jobs', requestSchema: 'match.scoreJobs.request.schema.json', responseSchema: 'match.scoreJobs.response.schema.json',
    note: 'Responses are recorded from the JavaScript scoreJobsLocal (backend/scripts/record-goldens.js).',
    cases: scoreCases.map((r, i) => ex(['semantic and keyword jobs on one page', 'resume without vectors scores every job by keywords', 'no jobs', 'a vector that is not axis-aligned'][i], r, { results: scoreJobsLocal(r) })),
    invalidRequests: [{ name: 'missing jobs', request: { resumeSkills: [], resumeText: '', resumeVectors: [] } }, { name: 'a vector holds a string', request: scoreReq({ resumeVectors: [['x']] }) }, { name: 'job without id', request: scoreReq({ jobs: [{ title: 't', skills: [], vectors: [] }] }) }, { name: 'unknown field', request: scoreReq({ resume: 'text' }) }],
  }), null, 1)}
`);
  const hybridDocs = [
    { id: 'v1:0', text: 'Backend engineer. Node.js, Express, MongoDB and Redis. Built REST APIs.' }, { id: 'v1:1', text: 'Education: BSc Computer Science' },
    { id: 'v2:0', text: 'Frontend developer. React, TypeScript, CSS and design systems.' }, { id: 'v3:0', text: 'Node.js and React full-stack developer with Docker and AWS.' },
    { id: 'v3:1', text: 'Led a team of five; mentored juniors; node.js code reviews.' }, { id: 'v4:0', text: 'Retail manager with inventory and customer service experience.' },
  ];
  const hybridReqs = [
    { query: 'node.js developer', chunks: hybridDocs, vectorHits: [{ id: 'v3:0', score: 0.9 }, { id: 'v1:0', score: 0.8 }, { id: 'v3:1', score: 0.5 }] },
    { query: 'node.js developer', chunks: hybridDocs, vectorHits: null },
    { query: 'react typescript', chunks: hybridDocs, vectorHits: [] },
    { query: 'the and of', chunks: hybridDocs, vectorHits: [{ id: 'v4:0', score: 0.3 }] },
    { query: 'node.js', chunks: [], vectorHits: null },
  ];
  fs.writeFileSync(path.join(exampleDir, 'retrieval.hybrid.json'), `${JSON.stringify(sortKeys({
    endpoint: 'POST /v1/retrieval/hybrid', requestSchema: 'retrieval.hybrid.request.schema.json', responseSchema: 'retrieval.hybrid.response.schema.json',
    note: 'Responses are recorded from the JavaScript rankHybridLocal (backend/scripts/record-goldens.js).',
    cases: hybridReqs.map((r, i) => ex(['lexical fused with vector hits', 'lexical only (semantic unavailable)', 'an empty vector list is still two fused lists', 'only stopwords in the query, vector hits decide', 'no chunks'][i], r, rankHybridLocal({ query: r.query, chunks: r.chunks, vectorChunkIds: r.vectorHits ? r.vectorHits.map((h) => h.id) : null }))),
    invalidRequests: [{ name: 'missing chunks', request: { query: 'x' } }, { name: 'chunk without text', request: { query: 'x', chunks: [{ id: 'a' }] } }, { name: 'vectorHits entry without score', request: { query: 'x', chunks: [], vectorHits: [{ id: 'a' }] } }],
  }), null, 1)}
`);
  const embedTexts2 = ['node.js developer', 'Zürich 😀', 'x'];
  const embedVectors = await Promise.all(embedTexts2.map((t) => embed(t)));
  fs.writeFileSync(path.join(exampleDir, 'embed.texts.json'), `${JSON.stringify(sortKeys({
    endpoint: 'POST /v1/embed', requestSchema: 'embed.texts.request.schema.json', responseSchema: 'embed.texts.response.schema.json',
    note: 'Recorded with the stub embedder (the service default and what CI uses); the real ONNX model has its own, separate tests.',
    cases: [ex('stub embedder, a document batch', { texts: embedTexts2, inputType: 'document' }, { model: 'stub', dimensions: 64, vectors: embedVectors }), ex('inputType is optional', { texts: ['x'] }, { model: 'stub', dimensions: 64, vectors: [embedVectors[2]] })],
    invalidRequests: [{ name: 'no texts', request: { texts: [] } }, { name: 'a text is a number', request: { texts: [1] } }, { name: 'unknown inputType', request: { texts: ['x'], inputType: 'other' } }, { name: 'too many texts', request: { texts: Array(65).fill('x') } }],
  }), null, 1)}
`);
  console.log('wrote contract examples');
  process.exit(0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
