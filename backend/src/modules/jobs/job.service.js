const jobRepository = require('./job.repository');
const outboxRepository = require('../outbox/outbox.repository');
const applicationRepository = require('./application.repository');
const resumeRepository = require('../resumes/resume.repository');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const { skillsIn } = require('../../lib/knownSkills');
const embeddingJobs = require('../retrieval/embeddingJobs');

// Pulling known skill names out of free text is plain string matching, not model inference,
// so the list is shared (lib/knownSkills.js) rather than owned by the AI layer.
const extractSkillsFromDescription = skillsIn;

// Every service function below hands the frontend `id`, never a raw Mongoose
// document's `_id` — same convention as resume.service.js's shapeResume().
/**
 * @param {(import("mongoose").Document<unknown, {}, { status: "draft" | "open" | "closed"; title: string; location: string; employmentType: "full_time" | "part_time" | "contract" | "internship"; description: string; orgId: import("mongoose").Types.ObjectId; createdBy: import("mongoose").Types.ObjectId; applicantCount: number; requirements?: { skills: string[]; } | null | undefined; } & import("mongoose").DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ status: "draft" | "open" | "closed"; title: string; location: string; employmentType: "full_time" | "part_time" | "contract" | "internship"; description: string; orgId: import("mongoose").Types.ObjectId; createdBy: import("mongoose").Types.ObjectId; applicantCount: number; requirements?: { skills: string[]; } | null | undefined; } & import("mongoose").DefaultTimestampProps & { _id: import("mongoose").Types.ObjectId; } & { __v: number; }, "id"> & import("mongoose").HydratedDocumentOverrides<{ id: string; }>) | null} job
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
    createdAt: job.createdAt,
  };
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {{ description: any; title?: any; location?: any; employmentType?: any; skills?: any; status?: any; }} payload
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
 * @param {import("mongoose").UpdateQuery<{ orgId: import("mongoose").Types.ObjectId; createdBy: import("mongoose").Types.ObjectId; title: string; location: string; employmentType: "full_time" | "part_time" | "contract" | "internship"; description: string; status: "draft" | "open" | "closed"; applicantCount: number; requirements?: { skills: string[]; } | null | undefined; } & import("mongoose").DefaultTimestampProps> | undefined} updates
 */
async function updateJob(orgId, userId, role, jobId, updates) {
  const existing = await jobRepository.findByIdScoped(orgId, jobId);
  if (!existing) throw ApiError.notFound('Job');

  // ':own' capability check that requirePermission() can't do itself — see
  // rbac.middleware.js's comment on why ownership checks live here, once the
  // resource is actually loaded.
  if (role !== 'org_admin' && String(existing.createdBy) !== String(userId)) {
    throw ApiError.forbidden('You can only edit jobs you created');
  }

  if (updates.description) updates.requirements = { skills: extractSkillsFromDescription(updates.description) };
  const updated = await jobRepository.updateJob(orgId, jobId, updates);
  await embeddingJobs.requestJobEmbedding(orgId, jobId, userId); // follows the new text; stale chunks are pruned
  return shapeJob(updated);
}

/**
 * @param {any} orgId
 * @param {{ limit?: number | undefined; } | undefined} query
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
  if (existing) throw ApiError.conflict('You have already applied to this job');

  const { items } = await resumeRepository.listByOrgUser(candidateOrgId, candidateUserId, { limit: 1 });
  if (!items[0]) throw ApiError.badRequest('Upload a resume before applying');

  // The application and the counter move together (DATA-03): a failure between
  // them used to leave an application the count did not include.
  const application = await transaction.run(async (session) => {
    const created = await applicationRepository.create(
      job.orgId,
      { jobId: job._id, candidateUserId, candidateOrgId, resumeId: items[0]._id },
      { session }
    );
    await jobRepository.incrementApplicantCount(job.orgId, jobId, { session });
    // Same transaction: the recruiter's notification cannot be lost (or sent for an application that was rolled back). The outbox relay delivers it.
    await outboxRepository.add(job.orgId, 'application.created', { applicationId: String(created._id), jobId: String(job._id), recruiterUserId: String(job.createdBy) }, { session });
    return created;
  });

  return { id: String(application._id), status: application.status };
}

module.exports = { createJob, getJob, updateJob, listJobs, getOpenJob, applyToJob };
