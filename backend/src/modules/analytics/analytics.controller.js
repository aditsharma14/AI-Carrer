const analyticsService = require('./analytics.service');

/**
 * @param {{ tenant: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { openJobs: any; activeCandidates: any; avgTimeToHireDays: any; offerAcceptanceRate: any; }): void; new (): any; }; }; }} res
 */
async function getOverview(req, res) {
  const result = await analyticsService.getOverview(req.tenant.id);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { stages: any; }): void; new (): any; }; }; }} res
 */
async function getHiringFunnel(req, res) {
  const result = await analyticsService.getHiringFunnel(req.tenant.id);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { points: any; }): void; new (): any; }; }; }} res
 */
async function getTimeToHire(req, res) {
  const result = await analyticsService.getTimeToHire(req.tenant.id);
  res.status(200).json(result);
}

module.exports = { getOverview, getHiringFunnel, getTimeToHire };
