const applicationService = require('./application.service');

// The candidate's own applications (ADR 0038).
/**
 * @param {any} req
 * @param {any} res
 */
async function listMine(req, res) {
  res.status(200).json(await applicationService.listMine(req.user.id, req.query));
}

/**
 * @param {any} req
 * @param {any} res
 */
async function withdraw(req, res) {
  res.status(200).json(await applicationService.withdraw(req.user.id, req.params.applicationId));
}

module.exports = { listMine, withdraw };
