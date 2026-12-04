const vectorStore = require('./vectorStore.instance');
const embeddingJobs = require('./embeddingJobs');
const { withCache } = require('../../ai/cache/aiCache');
const { cosine } = require('../../ai/rag/vectorCodec');
const { tokenize, coverage } = require('../../ai/rag/lexical');
const { diffSkills } = require('../../ai/services/jobMatcher.service');
const logger = require('../../config/logger');
const metrics = require('../../lib/metrics');

const REQUEST_THROTTLE_SECONDS = 5 * 60;

// Scores jobs against a seeker's resume from PERSISTED vectors (RAG-01, PERF-01): no embedding
// call, whatever the number of jobs. (Before, every job cost two.)
//
// Semantic score: for each chunk of the job, its best cosine against the resume's chunks;
// the score is the mean of those, as a percentage. A job whose every requirement is echoed
// somewhere in the resume scores high however long the resume is.
//
// When the resume or the job has no vectors yet (a job just posted, a resume just uploaded,
// a model change not yet backfilled) the job gets a keyword-only score and
// `scoreMethod: 'keyword'`, and an embed job is queued so the next look is semantic. The
// request never waits for an embedding.
async function scoreJobsForResume({ resumeOrgId, resumeVersion, userId, jobs }) {
  const versionId = String(resumeVersion._id);
  let resumeChunks = [];
  let jobChunksByOwner = new Map();

  try {
    resumeChunks = await vectorStore.listChunks({ orgId: resumeOrgId, ownerType: 'resumeVersion', ownerIds: [versionId] });
    if (jobs.length > 0) {
      // Open jobs are visible to every seeker (job.repository listOpenAcrossOrgs), so reading
      // their vectors across tenants exposes nothing the job list does not. The owner list
      // is exactly the page of jobs being scored.
      const rows = await vectorStore.listChunks({ acrossOrgs: true, ownerType: 'job', ownerIds: jobs.map((j) => String(j._id)) });
      for (const row of rows) jobChunksByOwner.set(row.ownerId, [...(jobChunksByOwner.get(row.ownerId) || []), row]);
    }
  } catch (err) {
    logger.warn('seeker matching: vector store unavailable, scoring by keywords', { error: err.message });
    metrics.observeRetrievalDegraded('seeker_matching', 'vector_store_unavailable');
    resumeChunks = [];
    jobChunksByOwner = new Map();
  }

  if (resumeChunks.length === 0) requestOnce(`resumeVersion:${versionId}`, () => embeddingJobs.requestResumeVersionEmbedding(resumeOrgId, versionId, userId));

  const resumeSkills = resumeVersion.structuredData?.skills || [];
  return jobs.map((job) => {
    const jobId = String(job._id);
    const jobChunks = jobChunksByOwner.get(jobId) || [];
    const { matchedSkills, gapSkills } = diffSkills(resumeSkills, job.requirements?.skills || []);

    if (resumeChunks.length > 0 && jobChunks.length > 0) {
      return { jobId, score: semanticScore(jobChunks.map((c) => c.vector), resumeChunks.map((c) => c.vector)), scoreMethod: 'semantic', matchedSkills, gapSkills };
    }

    metrics.observeRetrievalDegraded('seeker_matching', 'no_vectors');
    if (jobChunks.length === 0) requestOnce(`job:${jobId}`, () => embeddingJobs.requestJobEmbedding(job.orgId, jobId, job.createdBy));
    return { jobId, score: keywordScore(job, resumeVersion, matchedSkills, gapSkills), scoreMethod: 'keyword', matchedSkills, gapSkills };
  });
}

// The semantic score itself, from vectors alone (no store): for each job chunk its best cosine
// against the resume's chunks, averaged, as a percentage. Exported so the evaluation lab
// (backend/scripts/score-cli.js) measures THIS function, not a reimplementation.
function semanticScore(jobVectors, resumeVectors) {
  const best = jobVectors.map((jv) => Math.max(...resumeVectors.map((rv) => cosine(jv, rv))));
  return toPercent(best.reduce((sum, v) => sum + v, 0) / best.length);
}

const toPercent = (similarity) => Math.max(0, Math.min(100, Math.round(similarity * 100)));

// Listed skills when the job has them (the share the resume has); otherwise how many of the
// job text's words appear in the resume.
function keywordScore(job, resumeVersion, matchedSkills, gapSkills) {
  const listed = matchedSkills.length + gapSkills.length;
  if (listed > 0) return Math.round((matchedSkills.length / listed) * 100);
  const resumeText = [resumeVersion.rawText, JSON.stringify(resumeVersion.structuredData || {})].filter(Boolean).join(' ');
  return Math.round(coverage(tokenize(`${job.title} ${job.description || ''}`), resumeText) * 100);
}

// At most one embed request per owner per few minutes, so refreshing the feed while the job
// is queued does not queue it again. Embedding is idempotent, so a duplicate would be wasted
// work, not wrong data. Fire and forget: the response never waits for it.
function requestOnce(key, request) {
  withCache(`embed-requested:${key}`, REQUEST_THROTTLE_SECONDS, async () => {
    await request();
    return true;
  }).catch((err) => logger.warn('could not request an embedding', { key, error: err.message }));
}

module.exports = { scoreJobsForResume, semanticScore };
