const jobRepository = require('./job.repository');
const outboxRepository = require('../outbox/outbox.repository');
const applicationRepository = require('./application.repository');
const resumeRepository = require('../resumes/resume.repository');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const { skillsIn } = require('../../lib/knownSkills');
const embeddingJobs = require('../retrieval/embeddingJobs');
const auditService = require('../audit/audit.service');
const { canMoveJob, allowedJobNext } = require('./job.transitions');

// Pulling known skill names out of free text is plain string matching, not model inference,
// so the list is shared (lib/knownSkills.js) rather than owned by the AI layer.
const extractSkillsFromDescription = skillsIn;

// Every service function below hands the frontend `id`, never a raw Mongoose
// document's `_id` — same convention as resume.service.js's shapeResume().
/**
 * @param {any} job
 */
function shapeJob(job) {
  return {
    id: String(job._id),
    title: job.title,
    location: job.location,
    employmentType: job.employmentType,
    description: job.description,
    requirements: job.requirements,
    status: job.status,
    applicantCount: job.applicantCount,
    contentRev: job.contentRev ?? 0,
    createdBy: job.createdBy ? String(job.createdBy) : null, // the pages offer Edit only to the person who made the job (or an administrator)
    createdAt: job.createdAt,
  };
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} payload
 */
async function createJob(orgId, userId, payload) {
  const skills = extractSkillsFromDescription(payload.description);
  const job = await jobRepository.createJob(orgId, userId, { ...payload, skills });
  await embeddingJobs.requestJobEmbedding(orgId, job._id, userId);
  return shapeJob(job);
}

/**
 * @param {any} orgId
 * @param {any} jobId
 */
async function getJob(orgId, jobId) {
  const job = await jobRepository.findByIdScoped(orgId, jobId);
  if (!job) throw ApiError.notFound('Job');
  return shapeJob(job);
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {string} role
 * @param {any} jobId
 * @param {any} payload the fields to change, and optionally `contentRev`: the revision of the text the caller read
 */
async function updateJob(orgId, userId, role, jobId, payload) {
  const { contentRev: expectedRev, ...updates } = payload;
  const existing = await jobRepository.findByIdScoped(orgId, jobId);
  if (!existing) throw ApiError.notFound('Job');

  // ':own' capability check that requirePermission() can't do itself — see
  // rbac.middleware.js's comment on why ownership checks live here, once the
  // resource is actually loaded.
  if (role !== 'org_admin' && String(existing.createdBy) !== String(userId)) {
    throw ApiError.forbidden('You can only edit jobs you created');
  }

  // Only a request that writes the text is checked against the revision it read; a status move never is.
  const checkedRev = expectedRev !== undefined && CONTENT_FIELDS.some((field) => field in updates) ? expectedRev : undefined;
  if (checkedRev !== undefined && (existing.contentRev ?? 0) !== checkedRev) throw staleEdit(existing);

  if (updates.description) updates.requirements = { skills: extractSkillsFromDescription(updates.description) };
  const { updated, from, changesStatus, to } = await writeAgainstCurrentStatus(orgId, jobId, existing.status, updates, checkedRev);
  if (changesStatus) {
    await auditService.record(orgId, userId, 'job.status_changed', { targetType: 'Job', targetId: updated._id, metadata: { from, to } });
  }
  await embeddingJobs.requestJobEmbedding(orgId, jobId, userId); // follows the new text; stale chunks are pruned
  return shapeJob(updated);
}

const STATUS_RACE_RETRIES = 3;
const CONTENT_FIELDS = ['title', 'location', 'employmentType', 'description'];

// The text changed since the caller read it. The answer carries the job as it is now (the same fields as GET /jobs/:jobId, and only after the
// permission checks above), so the form can show what is different and let the person choose.
/**
 * @param {any} job
 */
function staleEdit(job) {
  return new ApiError(409, 'STALE_EDIT', 'This job was changed by someone else after you opened it.', { current: shapeJob(job) });
}

// Saves every field that was asked for, or says it did not (409), never "success" with something dropped. A request that changes the
// status writes only while the job still has the status it was judged against; if someone else moved it first, the request is judged
// again against the new status (publish a job that was closed meanwhile is a reopen, a close of a job already closed is already done)
// and written again. A request that does not change the status carries no status and so cannot undo anyone else's move. Only a request
// whose ONLY change is a status the job already has may end without a write.
/**
 * @param {any} orgId
 * @param {any} jobId
 * @param {string} from the status the caller read
 * @param {any} updates
 * @param {number | undefined} expectedRev the text revision the write must still find; a miss because of it is a STALE_EDIT, never a status race
 */
async function writeAgainstCurrentStatus(orgId, jobId, from, updates, expectedRev) {
  const { status: to, ...fields } = updates;
  for (let attempt = 0; attempt < STATUS_RACE_RETRIES; attempt++) {
    const changesStatus = to !== undefined && to !== from;
    if (changesStatus && !canMoveJob(from, to)) {
      throw ApiError.conflict(`A job that is '${from}' cannot become '${to}'. Allowed: ${allowedJobNext(from).join(', ') || 'none'}.`);
    }
    const body = changesStatus ? updates : fields;
    const updated = await jobRepository.updateJob(orgId, jobId, body, { ...(changesStatus ? { expectedStatus: from } : {}), ...(expectedRev !== undefined ? { expectedContentRev: expectedRev } : {}) });
    if (updated) return { updated, from, changesStatus, to };
    const now = await jobRepository.findByIdScoped(orgId, jobId);
    if (!now) throw ApiError.notFound('Job');
    if (expectedRev !== undefined && (now.contentRev ?? 0) !== expectedRev) throw staleEdit(now); // the text moved: not a status race, no second attempt
    if (Object.keys(fields).length === 0 && now.status === to) return { updated: now, from, changesStatus: false, to };
    from = now.status;
  }
  throw ApiError.conflict('This job was changed by someone else. Reload and try again.');
}

/**
 * @param {any} orgId
 * @param {any} query
 */
async function listJobs(orgId, query) {
  const page = await jobRepository.listByOrg(orgId, query);
  return { items: page.items.map(shapeJob), nextCursor: page.nextCursor };
}

/**
 * @param {any} jobId
 */
async function getOpenJob(jobId) {
  const job = await jobRepository.findOpenByIdAnyOrg(jobId);
  if (!job) throw ApiError.notFound('Job');
  return job;
}

// The one write in the system where the acting org isn't req.tenant.id.
// Applying to a job is inherently a cross-tenant action: the candidate's
// session is scoped to their own personal org, but the write lands in the
// job's (recruiter) org. See application.model.js for the full rationale.
/**
 * @param {any} candidateUserId
 * @param {any} candidateOrgId
 * @param {any} jobId
 */
async function applyToJob(candidateUserId, candidateOrgId, jobId) {
  const job = await getOpenJob(jobId);

  const existing = await applicationRepository.findByJobAndCandidate(jobId, candidateUserId);
  // Applying again is allowed after a withdrawal (ADR 0038); anything else already on file is a conflict.
  if (existing && existing.status !== 'withdrawn') throw ApiError.conflict('You have already applied to this job');

  const { items } = await resumeRepository.listByOrgUser(candidateOrgId, candidateUserId, { limit: 1 });
  if (!items[0]) throw ApiError.badRequest('Upload a resume before applying');

  // The application and the counter move together (DATA-03): a failure between
  // them used to leave an application the count did not include.
  const application = await transaction.run(async (session) => {
    const created = existing
      ? await applicationRepository.reopen(existing._id, candidateUserId, items[0]._id, { session })
      : await applicationRepository.create(job.orgId, { jobId: job._id, candidateUserId, candidateOrgId, resumeId: items[0]._id }, { session });
    if (!created) return null; // another request reopened it first
    await jobRepository.incrementApplicantCount(job.orgId, jobId, { session });
    // Same transaction: the recruiter's notification cannot be lost (or sent for an application that was rolled back). The outbox relay delivers it.
    // Applying again names the application again, so the notification's key carries how many moves it has had.
    await outboxRepository.add(job.orgId, 'application.created', { applicationId: String(created._id), jobId: String(job._id), recruiterUserId: String(job.createdBy), round: created.statusHistory.length }, { session });
    return created;
  });
  if (!application) throw ApiError.conflict('You have already applied to this job');

  return { id: String(application._id), status: application.status };
}

module.exports = { createJob, getJob, updateJob, listJobs, getOpenJob, applyToJob };
