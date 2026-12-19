const feedbackService = require('./feedback.service');

/**
 * @param {any} req
 * @param {any} res
 */
async function submit(req, res) {
  res.status(201).json(await feedbackService.submit(req.tenant.id, req.user.id, req.body));
}

/**
 * @param {any} req
 * @param {any} res
 */
async function list(req, res) {
  res.status(200).json(await feedbackService.list(req.tenant.id));
}

module.exports = { submit, list };
