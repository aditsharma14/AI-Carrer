const { errorMessage } = require('../../lib/errorMessage');
const vectorStore = require('./vectorStore.instance');
const embeddingJobs = require('./embeddingJobs');
const { withCache } = require('../../ai/cache/aiCache');
const { cosine } = require('../../ai/rag/vectorCodec');
const { tokenize, coverage } = require('../../ai/rag/lexical');
const { diffSkills } = require('../../ai/services/jobMatcher.service');
const { maskResumeVersion, maskSkills } = require('../../ai/privacy/maskAttributes');
const { namesByUserId } = require('./accountNames');
const logger = require('../../config/logger');
const metrics = require('../../lib/metrics');
const env = require('../../config/env');
const { getClient, AiServiceError } = require('../../ai/serviceClient');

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
/**
 * @param {{ resumeOrgId: any, resumeVersion: any, userId: any, jobs: any }} param0
 */
async function scoreJobsForResume({ resumeOrgId, resumeVersion, userId, jobs }) {
  const versionId = String(resumeVersion._id);
  let resumeChunks;
  let jobChunksByOwner = new Map();

  try {
    resumeChunks = await vectorStore.listChunks({ orgId: resumeOrgId, ownerType: 'resumeVersion', ownerIds: [versionId] });
    if (jobs.length > 0) {
      // Open jobs are visible to every seeker (job.repository listOpenAcrossOrgs), so reading
      // their vectors across tenants exposes nothing the job list does not. The owner list
      // is exactly the page of jobs being scored.
      const rows = await vectorStore.listChunks({ acrossOrgs: true, ownerType: 'job', ownerIds: jobs.map((/** @type {{ _id: any; }} */ j) => String(j._id)) });
      for (const row of rows) jobChunksByOwner.set(row.ownerId, [...(jobChunksByOwner.get(row.ownerId) || []), row]);
    }
  } catch (err) {
    logger.warn('seeker matching: vector store unavailable, scoring by keywords', { error: errorMessage(err) });
    metrics.observeRetrievalDegraded('seeker_matching', 'vector_store_unavailable');
    resumeChunks = [];
    jobChunksByOwner = new Map();
  }

  if (resumeChunks.length === 0) requestOnce(`resumeVersion:${versionId}`, () => embeddingJobs.requestResumeVersionEmbedding(resumeOrgId, versionId, userId));

  const resumeSkills = maskSkills(resumeVersion.structuredData?.skills); // a skill field is free text too: no email or link leaves in it
  const resumeVectors = resumeChunks.map((/** @type {{ vector: any; }} */ c) => c.vector);
  const jobInputs = jobs.map((/** @type {{ _id: any; title: any; description: any; requirements: { skills: any; }; }} */ job) => ({
    id: String(job._id),
    title: job.title,
    description: job.description ?? null,
    skills: job.requirements?.skills || [],
    vectors: (jobChunksByOwner.get(String(job._id)) || []).map((/** @type {{ vector: any; }} */ c) => c.vector),
  }));
  // The resume's text is only read for a keyword score, so it is only built (and sent) when some job needs one.
  const needsText = resumeVectors.length === 0 || jobInputs.some((/** @type {{ vectors: string | any[]; }} */ j) => j.vectors.length === 0);
  const names = needsText ? (await namesByUserId([userId])).get(String(userId)) ?? [] : [];
  const maskedVersion = needsText ? maskResumeVersion(resumeVersion, { names }) : resumeVersion; // name and graduation year never reach a score
  const resumeText = needsText ? [maskedVersion.rawText, JSON.stringify(maskedVersion.structuredData || {})].filter(Boolean).join(' ') : '';
  const input = { resumeSkills, resumeText, resumeVectors, jobs: jobInputs };

  // Scoring is pure arithmetic over the vectors read above: in JavaScript, or, behind AI_SERVICE_MATCH, in the Python service
  // (one call for the whole page). The service is only ever sent vectors and texts Node already read for THIS caller.
  const { result } = await getClient().run('match.scoreJobs', {
    enabled: env.aiService.flags.match,
    payload: () => toWire(input),
    fallback: async () => ({ results: scoreJobsLocal(input) }),
    check: (/** @type {{ results: any[]; }} */ response) => {
      const ids = new Set(response.results.map((/** @type {{ jobId: any; }} */ r) => r.jobId));
      if (response.results.length !== jobInputs.length || jobInputs.some((/** @type {{ id: any; }} */ j) => !ids.has(j.id))) throw new AiServiceError('bad_response', 'AI service returned results for a different set of jobs');
    },
  });

  const byJob = new Map(result.results.map((/** @type {{ jobId: any; }} */ r) => [r.jobId, r]));
  return jobs.map((/** @type {{ _id: any; orgId: any; createdBy: any; }} */ job) => {
    const jobId = String(job._id);
    const scored = byJob.get(jobId);
    if (scored.scoreMethod === 'keyword') {
      // Without vectors for this job or resume: a keyword-only score, flagged, and the missing embedding is requested.
      metrics.observeRetrievalDegraded('seeker_matching', 'no_vectors');
      if ((jobChunksByOwner.get(jobId) || []).length === 0) requestOnce(`job:${jobId}`, () => embeddingJobs.requestJobEmbedding(job.orgId, jobId, job.createdBy));
    }
    return scored;
  });
}

// Stored vectors are Float32Arrays; JSON needs plain arrays (the values are the same doubles, so the Python side computes on exactly what JavaScript would).
const toWire = (/** @type {{ resumeSkills?: any; resumeText?: string; resumeVectors: any; jobs: any; }} */ input) => ({ ...input, resumeVectors: input.resumeVectors.map((/** @type {ArrayLike<any> | Iterable<any>} */ v) => Array.from(v)), jobs: input.jobs.map((/** @type {{ vectors: any[]; }} */ j) => ({ ...j, vectors: j.vectors.map((/** @type {ArrayLike<any> | Iterable<any>} */ v) => Array.from(v)) })) });

// The scoring of one page of jobs against one resume, in JavaScript. Pure: vectors and texts in, scores out. The Python service
// implements the same function (ai_service/service/blueprints/match.py) and parity tests compare the two.
/**
 * @param {{ resumeSkills: any, resumeText: any, resumeVectors: any, jobs: any }} param0
 */
function scoreJobsLocal({ resumeSkills, resumeText, resumeVectors, jobs }) {
  return jobs.map((/** @type {{ skills: any[]; vectors: string | any[]; id: any; }} */ job) => {
    const { matchedSkills, gapSkills } = diffSkills(resumeSkills, job.skills);
    if (resumeVectors.length > 0 && job.vectors.length > 0) {
      return { jobId: job.id, score: semanticScore(/** @type {any} */ (job.vectors), resumeVectors), scoreMethod: 'semantic', matchedSkills, gapSkills };
    }
    return { jobId: job.id, score: keywordScoreFromText(/** @type {any} */ (job), resumeText, matchedSkills, gapSkills), scoreMethod: 'keyword', matchedSkills, gapSkills };
  });
}

// The semantic score itself, from vectors alone (no store): for each job chunk its best cosine
// against the resume's chunks, averaged, as a percentage. Exported so the evaluation lab
// (backend/scripts/score-cli.js) measures THIS function, not a reimplementation.
/**
 * @param {any[]} jobVectors
 * @param {any[]} resumeVectors
 */
function semanticScore(jobVectors, resumeVectors) {
  const best = jobVectors.map((/** @type {any} */ jv) => Math.max(...resumeVectors.map((/** @type {string | any[]} */ rv) => cosine(jv, rv))));
  return toPercent(best.reduce((/** @type {any} */ sum, /** @type {any} */ v) => sum + v, 0) / best.length);
}

const toPercent = (/** @type {number} */ similarity) => Math.max(0, Math.min(100, Math.round(similarity * 100)));

// Listed skills when the job has them (the share the resume has); otherwise how many of the
// job text's words appear in the resume.
/**
 * @param {{ title: any; description: any; }} job
 * @param {any} resumeText
 * @param {any} matchedSkills
 * @param {any} gapSkills
 */
function keywordScoreFromText(job, resumeText, matchedSkills, gapSkills) {
  const listed = matchedSkills.length + gapSkills.length;
  if (listed > 0) return Math.round((matchedSkills.length / listed) * 100);
  return Math.round(coverage(tokenize(`${job.title} ${job.description || ''}`), resumeText) * 100);
}

// At most one embed request per owner per few minutes, so refreshing the feed while the job
// is queued does not queue it again. Embedding is idempotent, so a duplicate would be wasted
// work, not wrong data. Fire and forget: the response never waits for it.
/**
 * @param {string} key
 * @param {{ (): Promise<void>; (): Promise<void>; (): any; }} request
 */
function requestOnce(key, request) {
  withCache(`embed-requested:${key}`, REQUEST_THROTTLE_SECONDS, async () => {
    await request();
    return true;
  }).catch((/** @type {{ message: any; }} */ err) => logger.warn('could not request an embedding', { key, error: err.message }));
}

module.exports = { scoreJobsForResume, scoreJobsLocal, semanticScore, keywordScoreFromText };
