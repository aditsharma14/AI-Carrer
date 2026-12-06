#!/usr/bin/env node
// Scoring bridge for the evaluation lab (ai_service/). Reads JSON lines from stdin, one pair per line,
//   {"id": "...", "resume": "<resume text>", "job": {"title": "...", "description": "...", "requiredSkills": [...]}}
// and prints one JSON line per pair with the PRODUCTION match scores:
//   {"id": "...", "semantic": 71, "pairwise": 64}
//   semantic  what a seeker sees (modules/retrieval/seekerMatching.js semanticScore, over chunk vectors)
//   pairwise  what a recruiter's ranking uses: the job description's vector against the whole resume's
//             (ai/services/jobMatcher.service.js scoreApplications, same cosineSimilarity and rounding)
// So the lab measures the real scoring code instead of reimplementing it. The embedding provider is
// whatever the environment selects (EMBEDDING_PROVIDER: stub by default, or ollama / huggingface).
// Only synthetic data may be fed to it. Nothing is stored; there is no database.
const readline = require('node:readline');

// The scoring code needs no database or secrets; these placeholders only satisfy the config check.
process.env.MONGODB_URI ||= 'mongodb://score-cli.invalid/none';
process.env.JWT_ACCESS_SECRET ||= 'score-cli';
process.env.JWT_REFRESH_SECRET ||= 'score-cli';
process.env.LOG_LEVEL ||= 'error';

const { chunkResumeVersion, chunkJob } = require('../src/ai/rag/chunking');
const { semanticScore } = require('../src/modules/retrieval/seekerMatching');
const aiClient = require('../src/ai/client/aiClient');
const { cosineSimilarity } = require('../src/ai/rag/embeddings');
const { maskResumeText } = require('../src/ai/privacy/maskAttributes');

const BATCH = 32;

async function embedAll(texts, inputType) {
  const out = [];
  for (let i = 0; i < texts.length; i += BATCH) out.push(...(await aiClient.embedMany(texts.slice(i, i + BATCH), { inputType })));
  return out;
}

async function scorePairs(pairs) {
  // Each distinct resume and job is embedded once, however many pairs mention it.
  const resumeKey = (p) => p.resumeId ?? p.resume;
  const jobKey = (p) => p.jobId ?? JSON.stringify(p.job);
  const resumes = new Map();
  const jobs = new Map();
  for (const p of pairs) {
    if (!resumes.has(resumeKey(p))) resumes.set(resumeKey(p), { text: p.resume, chunks: chunkResumeVersion({ rawText: p.resume }) });
    if (!jobs.has(jobKey(p))) jobs.set(jobKey(p), { job: p.job, chunks: chunkJob({ title: p.job.title, description: p.job.description, requirements: { skills: p.job.requiredSkills || [] } }) });
  }
  const resumeList = [...resumes.values()];
  const jobList = [...jobs.values()];
  const chunkVectors = await embedAll(resumeList.flatMap((r) => r.chunks.map((c) => c.text)), 'document');
  const jobChunkVectors = await embedAll(jobList.flatMap((j) => j.chunks.map((c) => c.text)), 'document');
  // what scoreApplications embeds for the recruiter's ranking: the resume text, masked like production (MASK_PROTECTED_ATTRIBUTES)
  const wholeResume = await embedAll(resumeList.map((r) => maskResumeText(r.text)), 'document');
  const wholeJob = await embedAll(jobList.map((j) => j.job.description || j.job.title), 'query');

  let at = 0;
  resumeList.forEach((r, i) => {
    r.vectors = chunkVectors.slice(at, at + r.chunks.length);
    at += r.chunks.length;
    r.whole = wholeResume[i];
  });
  at = 0;
  jobList.forEach((j, i) => {
    j.vectors = jobChunkVectors.slice(at, at + j.chunks.length);
    at += j.chunks.length;
    j.whole = wholeJob[i];
  });

  return pairs.map((p) => {
    const r = resumes.get(resumeKey(p));
    const j = jobs.get(jobKey(p));
    return {
      id: p.id,
      semantic: semanticScore(j.vectors, r.vectors),
      // the same arithmetic scoreApplications applies to a job vector and a resume vector
      pairwise: Math.round(cosineSimilarity(j.whole, r.whole) * 100),
    };
  });
}

async function main() {
  const pairs = [];
  for await (const line of readline.createInterface({ input: process.stdin })) {
    if (line.trim()) pairs.push(JSON.parse(line));
  }
  const rows = await scorePairs(pairs);
  // The app's Redis client reconnects forever when there is no Redis; this tool needs none, so it
  // exits explicitly once its output is flushed.
  const exit = () => process.exit(0);
  process.stdout.write(rows.map((row) => `${JSON.stringify(row)}\n`).join(''), exit);
  setTimeout(exit, 1500); // the write callback does not always fire on a closed pipe; never hang on it
}

module.exports = { scorePairs };

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`score-cli: ${err.message}\n`);
    process.exit(1);
  });
}
