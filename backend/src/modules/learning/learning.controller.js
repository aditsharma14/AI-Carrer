const learningService = require('./learning.service');

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; query: { skillGapReportId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: any; }): void; new (): any; }; }; }} res
 */
async function getRecommendations(req, res) {
  const result = await learningService.getRecommendations(req.tenant.id, req.user.id, req.query.skillGapReportId);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: any; }): void; new (): any; }; }; }} res
 */
async function getLatest(req, res) {
  const result = await learningService.getLatest(req.tenant.id, req.user.id);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; body: { skillGapReportId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { runId: any; status: any; reason: any; pending: any; items: any; }): void; new (): any; }; }; }} res
 */
async function proposePlan(req, res) {
  const result = await learningService.proposePlan(req.tenant.id, req.user.id, req.body?.skillGapReportId);
  res.status(200).json(result);
}

module.exports = { getRecommendations, proposePlan, getLatest };
