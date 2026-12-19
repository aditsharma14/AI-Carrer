const agentRunService = require('./agentRun.service');

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { runId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; agent: any; status: any; reason: any; budget: any; usage: any; startedAt: any; finishedAt: any; pending: { tool: any; description: any; args: any; } | null; steps: any; }): void; new (): any; }; }; }} res
 */
async function getRun(req, res) {
  res.status(200).json(await agentRunService.getRun(req.tenant.id, req.user.id, req.params.runId));
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { runId: any; }; body: { decision: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { runId: any; status: any; reason: any; reply: any; pending: any; }): void; new (): any; }; }; }} res
 */
async function decide(req, res) {
  res.status(200).json(await agentRunService.decide(req.tenant.id, req.user.id, req.params.runId, req.body.decision));
}

module.exports = { getRun, decide };
