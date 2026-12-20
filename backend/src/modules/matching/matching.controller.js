const matchingService = require('./matching.service');

/**
 * @param {any} req
 * @param {any} res
 */
async function triggerMatching(req, res) {
  const result = await matchingService.triggerMatching(req.tenant.id, req.params.jobId, req.user.id);
  res.status(202).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function listSeekerMatches(req, res) {
  const result = await matchingService.listSeekerMatches(req.tenant.id, req.user.id, req.query);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function getSeekerMatch(req, res) {
  const result = await matchingService.getSeekerMatch(req.tenant.id, req.user.id, req.params.jobId);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function listCandidates(req, res) {
  const result = await matchingService.listCandidates(req.tenant.id, req.params.jobId, req.user.id);
  res.status(200).json({ items: result, nextCursor: null });
}

/**
 * @param {any} req
 * @param {any} res
 */
async function searchCandidates(req, res) {
  const { q, jobId, limit } = req.query;
  const result = await matchingService.searchCandidates(req.tenant.id, req.user.id, { q, jobId, limit });
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function getCandidate(req, res) {
  const jobId = req.query.jobId;
  const result = await matchingService.getCandidateDetail(req.tenant.id, jobId, req.params.candidateId, req.user.id);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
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
