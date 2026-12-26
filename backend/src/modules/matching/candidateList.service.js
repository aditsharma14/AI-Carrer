const matchingRepository = require('./matching.repository');
const applicationRepository = require('../jobs/application.repository');
const jobRepository = require('../jobs/job.repository');
const userRepository = require('../identity/user.repository');
const auditService = require('../audit/audit.service');
const ApiError = require('../../lib/ApiError');
const { calibrateScore } = require('../../ai/calibration/calibrate');
const { decodeCandidateCursor, encodeCandidateCursor } = require('./candidateCursor');

// The score a person sees: calibrated when a calibration for the current embedding model exists
// (so that "70" means about a 70% chance of a real fit), with the raw score kept alongside. A
// keyword-only score is not a similarity and is never calibrated. Calibration is monotone, so the
// order of results is unchanged.
/**
 * @param {number} raw
 * @param {string} kind
 */
function shownScore(raw, kind, { calibratable = true } = {}) {
  const result = calibratable ? calibrateScore(raw, { kind }) : { score: raw, calibrated: false };
  return { score: result.score, rawScore: raw, calibrated: result.calibrated };
}

// Ranked candidates for a job: a PAGE of persisted scores (best first), then applicants nobody has scored (newest first). No LLM call here.
// The cost of a page does not grow with its size or the applicant count (ADR 0046, candidateListPages.test.js).
// A candidate whose account was deleted still has match results and applications; show a placeholder instead of failing the list (API-06).
const FORMER_CANDIDATE_NAME = 'Former candidate';
const CANDIDATE_PAGE_DEFAULT = 50;

/** @typedef {import('mongoose').Types.ObjectId | string} Id */
/** @typedef {Awaited<ReturnType<typeof matchingRepository.pageByScore>>[number] & { rank: number }} ScoredRow */
/** @typedef {{ unscored: Awaited<ReturnType<typeof applicationRepository.listAllByJob>>, next: object | null }} UnscoredPart */

// The part of the page that comes from scores: best first, after the row the cursor names. next is where a following page starts (null: the
// scored part ended on this page).
/**
 * @param {Id} orgId
 * @param {Id} jobId
 * @param {ReturnType<typeof decodeCandidateCursor>} state
 * @param {number} limit
 * @param {string} stamp
 */
async function readScoredPart(orgId, jobId, state, limit, stamp) {
  /** @type {ScoredRow[]} */
  const scored = [];
  /** @type {object | null} */
  let next = null;
  if (state && state.p !== 'r') return { scored, next };
  const docs = await matchingRepository.pageByScore(orgId, jobId, { after: state ? { score: state.score, id: state.id } : null, limit });
  const taken = docs.slice(0, limit);
  const before = state?.n ?? 0;
  taken.forEach((doc, i) => scored.push({ ...doc, rank: before + i + 1 }));
  if (docs.length > limit) {
    const last = taken[taken.length - 1];
    next = { p: 'r', score: last.score, id: String(last._id), n: before + taken.length, v: stamp };
  }
  return { scored, next };
}

// The part nobody has scored (newest first), which fills what is left of the page after the scored part.
/**
 * @param {Id} orgId
 * @param {Id} jobId
 * @param {ReturnType<typeof decodeCandidateCursor>} state
 * @param {{ room: number, scoredIds: import('mongoose').Types.ObjectId[], unrankedTotal: number, stamp: string }} where
 * @returns {Promise<UnscoredPart>}
 */
async function readUnscoredPart(orgId, jobId, state, { room, scoredIds, unrankedTotal, stamp }) {
  if (room === 0) {
    // The scored rows ended exactly at the end of this page: the applicants nobody has scored start the next one.
    return { unscored: [], next: unrankedTotal > 0 ? { p: 'u', v: stamp } : null };
  }
  const result = await applicationRepository.pageUnscored(orgId, jobId, scoredIds, { cursor: state?.p === 'u' ? state.cursor : undefined, limit: room });
  return { unscored: result.items, next: result.nextCursor ? { p: 'u', cursor: result.nextCursor, v: stamp } : null };
}

/**
 * @param {Id} orgId
 * @param {Id} jobId
 * @param {Id} actorUserId
 * @param {{ cursor?: string, limit?: number }} [page]
 */
async function listCandidates(orgId, jobId, actorUserId, { cursor, limit = CANDIDATE_PAGE_DEFAULT } = {}) {
  // A job of another organization and a job that exists nowhere answer the same way (404), so
  // the id cannot be used to learn whether a job exists elsewhere.
  const job = await jobRepository.findByIdScoped(orgId, jobId);
  if (!job) throw ApiError.notFound('Job');
  const state = decodeCandidateCursor(cursor);

  // A recruiter looking at people's applications is recorded (AUD-01): who, which job. Opening the list is one view; asking for the next page is not another.
  if (!state) await auditService.record(orgId, actorUserId, 'candidate.list_viewed', { targetType: 'Job', targetId: jobId });

  // The ranking this page is read from. The cursor of a later page carries the one the first page saw: if matching has run in between, the
  // cursor points into a list that is no longer the one the recruiter is reading, so say so instead of skipping or repeating people.
  const stamp = await matchingRepository.rankingStamp(orgId, jobId);
  if (state?.v !== undefined && state.v !== stamp) throw new ApiError(409, 'RANKING_CHANGED', 'The ranking changed while you were reading it. Reload the list.');

  const { scored, next: afterScored } = await readScoredPart(orgId, jobId, state, limit, stamp);
  const scoredIds = await matchingRepository.scoredApplicationIds(orgId, jobId);
  const unrankedTotal = await applicationRepository.countUnscored(orgId, jobId, scoredIds);
  /** @type {UnscoredPart} */
  const none = { unscored: [], next: null };
  const { unscored, next: afterUnscored } = afterScored ? none : await readUnscoredPart(orgId, jobId, state, { room: limit - scored.length, scoredIds, unrankedTotal, stamp });
  const next = afterScored ?? afterUnscored;

  // Everyone on the page, in one read each: their names, and the stage of the scored ones.
  const [names, statuses] = await Promise.all([
    userRepository.findNamesByIds([...scored, ...unscored].map((row) => row.candidateUserId)),
    applicationRepository.statusesOf(orgId, jobId, scored.map((row) => row.applicationId)),
  ]);
  const nameOf = new Map(names.map((user) => [String(user._id), user.name]));
  const nameFor = (/** @type {unknown} */ userId) => nameOf.get(String(userId)) ?? FORMER_CANDIDATE_NAME;

  const rows = scored.map((result) => ({
    id: String(result.candidateUserId),
    applicationId: String(result.applicationId),
    status: statuses.get(String(result.applicationId)) ?? null,
    name: nameFor(result.candidateUserId),
    headline: result.matchedSkills.slice(0, 2).join(', ') || undefined,
    ranked: true,
    score: shownScore(result.score, 'pairwise').score,
    rawScore: result.score,
    rank: result.rank,
    topSkills: result.matchedSkills,
  }));
  // Applicants nobody has scored yet come after the ranked ones, marked as not ranked.
  const unrankedRows = unscored.map((application) => ({
    id: String(application.candidateUserId),
    applicationId: String(application._id),
    status: application.status ?? null,
    name: nameFor(application.candidateUserId),
    ranked: false,
    score: null,
    rawScore: null,
    rank: null,
    topSkills: [],
  }));
  // unrankedTotal is every applicant without a score, not only those on this page.
  return { items: [...rows, ...unrankedRows], nextCursor: next ? encodeCandidateCursor(next) : null, unrankedTotal };
}

module.exports = { listCandidates, shownScore, FORMER_CANDIDATE_NAME };
