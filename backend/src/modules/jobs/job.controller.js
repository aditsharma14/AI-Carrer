const applicationService = require('./application.service');
const jobService = require('./job.service');

/**
 * @param {any} req
 * @param {any} res
 */
async function createJob(req, res) {
  const job = await jobService.createJob(req.tenant.id, req.user.id, req.body);
  res.status(201).json(job);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function listJobs(req, res) {
  const result = await jobService.listJobs(req.tenant.id, req.query);
  res.status(200).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function getJob(req, res) {
  const job = await jobService.getJob(req.tenant.id, req.params.jobId);
  res.status(200).json(job);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function updateJob(req, res) {
  const job = await jobService.updateJob(req.tenant.id, req.user.id, req.tenant.role, req.params.jobId, req.body);
  res.status(200).json(job);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function applyToJob(req, res) {
  const result = await jobService.applyToJob(req.user.id, req.tenant.id, req.params.jobId);
  res.status(201).json(result);
}

/**
 * @param {any} req
 * @param {any} res
 */
async function updateApplicationStatus(req, res) {
  const result = await applicationService.changeStatus(
    req.tenant.id,
    req.user.id,
    req.params.jobId,
    req.params.applicationId,
    req.body.status,
    req.body.expectedStatus
  );
  res.status(200).json(result);
}

module.exports = { createJob, listJobs, getJob, updateJob, applyToJob, updateApplicationStatus };
