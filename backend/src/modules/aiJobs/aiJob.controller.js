const ApiError = require('../../lib/ApiError');
const aiJobRepository = require('./aiJob.repository');

// No service layer here on purpose — "look this job up by id and return its
// status" has no business logic to coordinate. Adding an empty pass-through
// service would be exactly the unnecessary abstraction the project avoids.
//
// Scope (RBAC-01): a job is readable by the member who started it and by an org_admin.
// Any other member of the organization gets 404, the same answer as for a job that does
// not exist, so they cannot even confirm it is there. (A job holds parsed resume data.)
/**
 * @param {{ tenant: { id: any; role: string; }; params: { jobId: any; }; user: { id: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { status: "queued" | "processing" | "done" | "failed_needs_review"; result: any; error: string | null | undefined; }): void; new (): any; }; }; }} res
 */
async function getStatus(req, res) {
  const job = await aiJobRepository.findByIdScoped(req.tenant.id, req.params.jobId);
  const isCreator = job && String(job.createdBy) === String(req.user.id);
  if (!job || !(isCreator || req.tenant.role === 'org_admin')) throw ApiError.notFound('AI job');

  res.status(200).json({
    status: job.status,
    result: job.status === 'done' ? job.result : undefined,
    error: job.status === 'failed_needs_review' ? job.error : undefined,
  });
}

module.exports = { getStatus };
