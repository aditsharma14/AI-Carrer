const { errorMessage } = require('../../lib/errorMessage');
const applicationRepository = require('../jobs/application.repository');
const jobRepository = require('../jobs/job.repository');
const resumeRepository = require('../resumes/resume.repository');
const userRepository = require('../identity/user.repository');
const auditService = require('../audit/audit.service');
const ApiError = require('../../lib/ApiError');
const logger = require('../../config/logger');
const metrics = require('../../lib/metrics');
const vectorStore = require('./vectorStore.instance');
const { embedQuery } = require('./queryEmbedding');
const { chunkResumeVersion } = require('../../ai/rag/chunking');
const { namesByUserId } = require('./accountNames');
const { tokenize, termSpans } = require('../../ai/rag/lexical');
const { rankHybrid } = require('./hybridRank');
const { findNameMatches } = require('./nameSearch');
const { rerankByRecency } = require('../../ai/rag/rerank');
const { groundSkills, isSupported } = require('../../ai/security/grounding');
const { canonicalSkill } = require('../../ai/skills/taxonomy');

const FORMER_CANDIDATE_NAME = 'Former candidate';
const VECTOR_CHUNK_HITS = 400; // chunk-level hits kept from the vector search before grouping by candidate
const EVIDENCE_PER_CANDIDATE = 3;
// A search reads, chunks and ranks every applicant it looks at in this process, and that work blocks the event loop, so every other request
// waits for it. Measured (ADR 0046, test/integration/candidateSearchSize.test.js): 100 applicants block it for 56 ms, 1,000 for 422 ms and
// 2,000 for 739 ms (about 0.4 ms each). 500 is where it stays under the quarter of a second a person does not notice; the search takes the
// NEWEST 500 applications and says how many older ones it left out. A job filter narrows the scope.
const SEARCH_APPLICATION_LIMIT = 500;

// Recruiter semantic candidate search (RAG-01).
//
// WHO IS SEARCHED. Only people who applied to THIS organization (optionally to one of its
// jobs). Applications live in the recruiter's tenant; the candidate's resume lives in the
// candidate's own tenant. So this is an explicit cross-tenant read, and its scope is the
// recruiter's own application list, read with the recruiter's orgId. That list yields
// (resumeId, candidateOrgId) pairs; the resume and vector reads are restricted to exactly
// those. No query text can widen the set: a candidate who did not apply here is never in it.
//
// HOW IT RANKS. Two rankings over the same candidates are fused by reciprocal rank fusion:
// BM25 over each resume's chunks (needs no vectors, no provider), and cosine over the stored
// chunk vectors (one embedding call for the query, none for any stored document). A
// candidate is scored by their best chunks. The existing recency rerank is applied to the
// fused order, using the application date.
//
// IF SEMANTIC IS UNAVAILABLE (provider down, nothing embedded yet, store error) the answer is
// lexical only and says so in `degraded`; search never fails because of it.
/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {{ q: any, jobId: any, limit?: any }} param2
 */
async function searchCandidates(orgId, actorUserId, { q, jobId, limit = 20 }) {
  if (jobId) {
    const job = await jobRepository.findByIdScoped(orgId, jobId);
    if (!job) throw ApiError.notFound('Job');
  }

  const [applications, inScope] = await Promise.all([
    applicationRepository.listForSearch(orgId, { jobId, limit: SEARCH_APPLICATION_LIMIT }),
    applicationRepository.countForSearch(orgId, { jobId }),
  ]);
  const olderLeftOut = Math.max(0, inScope - applications.length);
  // One result per person: their newest application in scope.
  const newestPerCandidate = new Map();
  for (const application of applications) {
    const key = String(application.candidateUserId);
    if (!newestPerCandidate.has(key)) newestPerCandidate.set(key, application);
  }
  const scoped = [...newestPerCandidate.values()];
  const nameMatches = await nameMatchesFor(q, scoped, limit);

  const refs = await resumeRepository.findCurrentVersionRefs(scoped.map((a) => ({ resumeId: a.resumeId, orgId: a.candidateOrgId })));
  const refByResume = new Map(refs.map((r) => [String(r._id), r]));
  const versions = await resumeRepository.findVersionsForSearch(refs.map((r) => ({ versionId: r.currentVersionId, orgId: r.orgId })));
  const versionById = new Map(versions.map((v) => [String(v._id), v]));

  // The candidates' account names, masked in the structured text of their resumes.
  const accountNames = await namesByUserId(scoped.map((a) => a.candidateUserId));

  // The pool, keyed by version id: the vector store's owner id for a resume.
  const pool = new Map();
  for (const application of scoped) {
    const ref = refByResume.get(String(application.resumeId));
    const version = ref && versionById.get(String(ref.currentVersionId));
    if (!version) continue;
    pool.set(String(version._id), { application, version, chunks: chunkResumeVersion(version, { names: accountNames.get(String(application.candidateUserId)) ?? [] }) });
  }

  /** @type {any} */
  const response = { query: q, mode: 'lexical', degraded: null, searched: pool.size, olderLeftOut, scanned: 0, truncated: false, unindexed: 0, items: [], nameMatches };
  if (pool.size === 0) {
    await recordSearch(orgId, actorUserId, jobId, response);
    return response;
  }
  const ownerIds = [...pool.keys()];

  // --- the chunks to rank: ONLY those of candidates in the tenant-scoped pool above (BM25 and fusion run in rankHybrid)
  /**
   * @type {{ id: string; text: any; }[]}
   */
  const lexicalDocs = [];
  for (const [versionId, { chunks }] of pool) chunks.forEach((/** @type {{ text: any; }} */ chunk, /** @type {any} */ index) => lexicalDocs.push({ id: `${versionId}:${index}`, text: chunk.text }));

  // --- semantic: best effort
  /** @type {any} */
  let vectorChunkHits = null; // [{ id: 'versionId:chunkIndex', score }], best first; null when semantic ranking is unavailable
  let vectorByOwner = new Map();
  try {
    const indexed = new Set(await vectorStore.ownersWithVectors({ acrossOrgs: true, ownerType: 'resumeVersion', ownerIds }));
    response.unindexed = ownerIds.length - indexed.size;
    if (indexed.size === 0) {
      response.degraded = { semantic: false, reason: 'no_vectors' };
    } else {
      const queryVector = await embedQuery(q);
      const { hits, scanned, truncated } = await vectorStore.search({
        acrossOrgs: true,
        ownerType: 'resumeVersion',
        queryVector,
        k: VECTOR_CHUNK_HITS,
        filter: { ownerIds },
      });
      response.scanned = scanned;
      response.truncated = truncated;
      vectorChunkHits = hits.map((/** @type {{ ownerId: any; chunkIndex: any; score: any; }} */ hit) => ({ id: `${hit.ownerId}:${hit.chunkIndex}`, score: hit.score }));
      vectorByOwner = groupChunks(vectorChunkHits);
      response.mode = 'hybrid';
    }
  } catch (err) {
    // Never an error to the caller: lexical results, flagged.
    logger.warn('candidate search: semantic ranking unavailable, answering lexically', { error: errorMessage(err) });
    response.degraded = { semantic: false, reason: 'embedding_unavailable' };
  }

  if (response.degraded) metrics.observeRetrievalDegraded('candidate_search', response.degraded.reason);

  // Lexical ranking (always available) fused with the vector ranking: in JavaScript, or in the Python service behind
  // AI_SERVICE_RETRIEVAL, falling back to JavaScript if the service is down.
  const { lexicalChunks, fused } = await rankHybrid({ query: q, chunks: lexicalDocs, vectorHits: response.mode === 'hybrid' ? vectorChunkHits : null });
  const lexicalByOwner = groupChunks(lexicalChunks);

  /** @type {any[]} */
  const reranked = /** @type {any[]} */ (rerankByRecency(fused.map((/** @type {{ id: any; }} */ f) => ({ ...f, createdAt: pool.get(f.id).application.createdAt }))))
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
    .slice(0, limit);

  const queryTerms = [...new Set(tokenize(q))];
  const queryCanon = canonicalTerms(queryTerms);

  response.items = await Promise.all(
    reranked.map(async (entry, i) => {
      const { application, version, chunks } = pool.get(entry.id);
      const user = await userRepository.findById(application.candidateUserId);
      const evidence = buildEvidence({ versionId: entry.id, chunks, queryTerms, lexical: lexicalByOwner.get(entry.id), vector: vectorByOwner.get(entry.id) });

      // Claims ("this candidate has the skills you asked for") are checked against the
      // evidence cited, by the same grounding that checks the resume parser's output.
      const claimed = (version.structuredData?.skills || []).filter((/** @type {any} */ skill) => queryCanon.has(canonicalSkill(skill)));
      for (const skill of claimed) addSupportingChunk(evidence, chunks, entry.id, skill, queryTerms);
      const { kept } = groundSkills(claimed, evidence.map((e) => e.text).join('\n'));

      return {
        candidateId: String(application.candidateUserId),
        applicationId: String(application._id),
        jobId: String(application.jobId),
        status: application.status,
        name: user?.name ?? FORMER_CANDIDATE_NAME,
        rank: i + 1,
        score: Number(entry.score.toFixed(5)),
        // Where this candidate ranked in each list (null: not in that list).
        signals: response.mode === 'hybrid' ? { lexicalRank: entry.ranks[0], vectorRank: entry.ranks[1] } : { lexicalRank: entry.ranks[0] },
        matchedSkills: kept,
        resumeFlagged: Boolean(version.security?.suspicious),
        evidence,
      };
    })
  );

  await recordSearch(orgId, actorUserId, jobId, response);
  return response;
}

// Candidates (among those already in scope) whose DISPLAY name the query names. Read from the account's `name`, which is never
// embedded or scored: it lists people, it does not rank them (see nameSearch.js).
/**
 * @param {any} q
 * @param {any[]} scoped
 * @param {number} limit
 */
async function nameMatchesFor(q, scoped, limit) {
  if (scoped.length === 0) return [];
  const users = await userRepository.findNamesByIds(scoped.map((/** @type {{ candidateUserId: any; }} */ a) => a.candidateUserId));
  const nameOf = new Map(users.map((u) => [String(u._id), u.name]));
  return findNameMatches(
    q,
    scoped.map((/** @type {{ candidateUserId: any; _id: any; jobId: any; status: any; }} */ a) => ({ candidateId: String(a.candidateUserId), applicationId: String(a._id), jobId: String(a.jobId), status: a.status, name: nameOf.get(String(a.candidateUserId)) })),
    limit
  );
}

// [{ id: 'versionId:chunkIndex', score }] (best first) -> Map(versionId -> [{ chunkIndex, score }]),
// the Map ordered by each version's best chunk, so its key order is the version ranking.
/**
 * @param {any} rankedChunks
 */
function groupChunks(rankedChunks) {
  const byOwner = new Map();
  for (const { id, score } of rankedChunks) {
    const cut = id.lastIndexOf(':');
    const ownerId = id.slice(0, cut);
    const list = byOwner.get(ownerId) || [];
    list.push({ chunkIndex: Number(id.slice(cut + 1)), score });
    byOwner.set(ownerId, list);
  }
  return byOwner;
}

/**
 * @param {any[]} terms
 */
function canonicalTerms(terms) {
  const out = new Set(terms.map(canonicalSkill));
  for (let i = 0; i + 1 < terms.length; i++) out.add(canonicalSkill(`${terms[i]} ${terms[i + 1]}`));
  return out;
}

// The chunks an explanation relies on: this candidate's best vector chunks and best lexical
// chunks, each with the character spans where a query term occurs. The id resolves to a stored
// chunk: `<resumeVersionId>:<chunkIndex>` is the (ownerId, chunkIndex) of its Embedding row.
/**
 * @param {{ versionId: any, chunks: any, queryTerms: string[], lexical?: any, vector?: any }} param0
 */
function buildEvidence({ versionId, chunks, queryTerms, lexical = [], vector = [] }) {
  /**
   * @type {{ chunkId: string; chunkIndex: any; chunkType: any; text: any; spans: { start: number; end: number; }[]; via: any[]; }[]}
   */
  const evidence = [];
  const seen = new Set();
  const add = (/** @type {string | number} */ chunkIndex, /** @type {string} */ via) => {
    const chunk = chunks[chunkIndex];
    if (!chunk || evidence.length >= EVIDENCE_PER_CANDIDATE) return;
    if (seen.has(chunkIndex)) {
      /** @type {any} */ (evidence.find((e) => e.chunkIndex === chunkIndex)).via.push(via);
      return;
    }
    seen.add(chunkIndex);
    evidence.push({ chunkId: `${versionId}:${chunkIndex}`, chunkIndex, chunkType: chunk.type, text: chunk.text, spans: termSpans(chunk.text, queryTerms), via: [via] });
  };
  const rounds = Math.max(lexical.length, vector.length, 1);
  for (let i = 0; i < rounds && evidence.length < EVIDENCE_PER_CANDIDATE; i++) {
    if (vector[i]) add(vector[i].chunkIndex, 'vector');
    if (lexical[i]) add(lexical[i].chunkIndex, 'lexical');
  }
  return evidence;
}

// A claimed skill must be backed by a cited chunk; if the chosen evidence does not mention it,
// cite the first chunk that does. If no chunk does, nothing is added and grounding drops the claim.
/**
 * @param {any[]} evidence
 * @param {any[]} chunks
 * @param {any} versionId
 * @param {any} skill
 * @param {Iterable<any> | null | undefined} queryTerms
 */
function addSupportingChunk(evidence, chunks, versionId, skill, queryTerms) {
  if (evidence.some((/** @type {{ text: any; }} */ e) => isSupported(skill, e.text))) return;
  const index = chunks.findIndex((/** @type {{ text: any; }} */ c) => isSupported(skill, c.text));
  if (index === -1 || evidence.some((/** @type {{ chunkIndex: any; }} */ e) => e.chunkIndex === index)) return;
  evidence.push({ chunkId: `${versionId}:${index}`, chunkIndex: index, chunkType: chunks[index].type, text: chunks[index].text, spans: termSpans(chunks[index].text, queryTerms), via: ['claim'] });
}

/**
 * @param {any} orgId
 * @param {any} actorUserId
 * @param {any} jobId
 * @param {{ query?: any; mode: any; degraded: any; searched: any; scanned?: number; truncated?: boolean; unindexed?: number; items: any; nameMatches: any; }} response
 */
async function recordSearch(orgId, actorUserId, jobId, response) {
  // Searching people's resumes is recorded (AUD-01), like viewing them. The query text is
  // not stored: it can contain anything a recruiter types.
  await auditService.record(orgId, actorUserId, 'candidate.searched', {
    targetType: jobId ? 'Job' : null,
    targetId: jobId || null,
    metadata: { mode: response.mode, degraded: response.degraded?.reason ?? null, searched: response.searched, returned: response.items.length, nameMatches: response.nameMatches.length },
  });
}

module.exports = { searchCandidates };
