const applicationService = require('./application.service');
const jobService = require('./job.service');

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; body: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; title: any; location: any; employmentType: any; description: any; requirements: any; status: any; applicantCount: any; createdAt: any; }): void; new (): any; }; }; }} res
 */
async function createJob(req, res) {
  const job = await jobService.createJob(req.tenant.id, req.user.id, req.body);
  res.status(201).json(job);
}

/**
 * @param {{ tenant: { id: any; }; query: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { items: any; nextCursor: string | null; }): void; new (): any; }; }; }} res
 */
async function listJobs(req, res) {
  const result = await jobService.listJobs(req.tenant.id, req.query);
  res.status(200).json(result);
}

/**
 * @param {{ tenant: { id: any; }; params: { jobId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; title: any; location: any; employmentType: any; description: any; requirements: any; status: any; applicantCount: any; createdAt: any; }): void; new (): any; }; }; }} res
 */
async function getJob(req, res) {
  const job = await jobService.getJob(req.tenant.id, req.params.jobId);
  res.status(200).json(job);
}

/**
 * @param {{ tenant: { id: any; role: any; }; user: { id: any; }; params: { jobId: any; }; body: any; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; title: any; location: any; employmentType: any; description: any; requirements: any; status: any; applicantCount: any; createdAt: any; }): void; new (): any; }; }; }} res
 */
async function updateJob(req, res) {
  const job = await jobService.updateJob(req.tenant.id, req.user.id, req.tenant.role, req.params.jobId, req.body);
  res.status(200).json(job);
}

/**
 * @param {{ user: { id: any; }; tenant: { id: any; }; params: { jobId: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; status: any; }): void; new (): any; }; }; }} res
 */
async function applyToJob(req, res) {
  const result = await jobService.applyToJob(req.user.id, req.tenant.id, req.params.jobId);
  res.status(201).json(result);
}

/**
 * @param {{ tenant: { id: any; }; user: { id: any; }; params: { jobId: any; applicationId: any; }; body: { status: any; }; }} req
 * @param {{ status: (arg0: number) => { (): any; new (): any; json: { (arg0: { id: string; jobId: string; status: "applied" | "screening" | "interviewing" | "offered" | "hired" | "rejected"; statusHistory: { from: any; to: any; by: string; at: any; }[]; }): void; new (): any; }; }; }} res
 */
async function updateApplicationStatus(req, res) {
  const result = await applicationService.changeStatus(
    req.tenant.id,
    req.user.id,
    req.params.jobId,
    req.params.applicationId,
    req.body.status
  );
  res.status(200).json(result);
}

module.exports = { createJob, listJobs, getJob, updateJob, applyToJob, updateApplicationStatus };
