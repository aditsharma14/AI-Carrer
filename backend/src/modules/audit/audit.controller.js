const auditService = require('./audit.service');

/**
 * @param {any} req
 * @param {any} res
 */
async function list(req, res) {
  const result = await auditService.list(req.tenant.id, req.query);
  res.status(200).json(result);
}

module.exports = { list };
