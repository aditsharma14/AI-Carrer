const matchingService = require('./matching.service');

/**
 * @param {{ tenant: { id: any; }; params: { jobId: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { jobId: string; status: string; }): void; new (): any; }; }; }} res
 */
async function triggerMatching(req, res) {
  const result = await matchingService.triggerMatching(req.tenant.id, req.params.jobId, req.user.id);
  res.status(202).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; query: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: any; nextCursor: string | null; degraded: any; }): void; new (): any; }; }; }} res
 */
async function listSeekerMatches(req, res) {
  const result = await matchingService.listSeekerMatches(req.tenant.id, req.user.id, req.query);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { jobId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { matchedSkills: any; gapSkills: any; matchScore: any; rawScore: any; calibrated: boolean; scoreMethod: any; job: { title: string; location: string; description: string; }; }): void; new (): any; }; }; }} res
 */
async function getSeekerMatch(req, res) {
  const result = await matchingService.getSeekerMatch(req.tenant.id, req.user.id, req.params.jobId);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; params: { jobId: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: { id: string; applicationId: string; status: "applied" | "screening" | "interviewing" | "offered" | "hired" | "rejected" | null; name: string; headline: any; score: any; rawScore: any; rank: any; topSkills: any; }[]; nextCursor: null; }): void; new (): any; }; }; }} res
 */
async function listCandidates(req, res) {
  const result = await matchingService.listCandidates(req.tenant.id, req.params.jobId, req.user.id);
  res.status(200).json({ items: result, nextCursor: null });
}

/**
 * @param {{ query: { q: any; jobId: any; limit: any; }; tenant: { id: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { query: any; mode: string; degraded: null; searched: number; scanned: number; truncated: boolean; unindexed: number; items: never[]; nameMatches: any; }): void; new (): any; }; }; }} res
 */
async function searchCandidates(req, res) {
  const { q, jobId, limit } = req.query;
  const result = await matchingService.searchCandidates(req.tenant.id, req.user.id, { q, jobId, limit });
  res.status(200).json(result);
}

/**
 * @param {{ query: { jobId: any; }; tenant: { id: any; }; params: { candidateId: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; applicationId: string; status: "applied" | "screening" | "interviewing" | "offered" | "hired" | "rejected"; statusHistory: { from: string | null; to: string; by: string; at: NativeDate; }[]; resumeFlagged: boolean; flagReasons: any; name: string; headline: string | undefined; score: any; rawScore: number | null; topSkills: string[]; experience: any; }): void; new (): any; }; }; }} res
 */
async function getCandidate(req, res) {
  const jobId = req.query.jobId;
  const result = await matchingService.getCandidateDetail(req.tenant.id, jobId, req.params.candidateId, req.user.id);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; params: { jobId: any; candidateId: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { summary: any; }): void; new (): any; }; }; }} res
 */
async function generateCandidateSummary(req, res) {
  const result = await matchingService.generateCandidateSummary(req.tenant.id, req.params.jobId, req.params.candidateId, req.user.id);
  res.status(200).json(result);
}

module.exports = {
  triggerMatching,
  listSeekerMatches,
  getSeekerMatch,
  listCandidates,
  searchCandidates,
  getCandidate,
  generateCandidateSummary,
};
