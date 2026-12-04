const agentRunService = require('./agentRun.service');

async function getRun(req, res) {
  res.status(200).json(await agentRunService.getRun(req.tenant.id, req.user.id, req.params.runId));
}

async function decide(req, res) {
  res.status(200).json(await agentRunService.decide(req.tenant.id, req.user.id, req.params.runId, req.body.decision));
}

module.exports = { getRun, decide };
