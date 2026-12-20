const resumeRepository = require('./resume.repository');
const uploadedFileRepository = require('./uploadedFile.repository');
const logger = require('../../config/logger');
const applicationRepository = require('../jobs/application.repository');
const ApiError = require('../../lib/ApiError');
const transaction = require('../../lib/transaction');
const auditService = require('../audit/audit.service');
const embeddingJobs = require('../retrieval/embeddingJobs');
const { enqueueAiJob, QUEUE_NAMES } = require('../../queue/queues');
const resumeReviewerService = require('../../ai/services/resumeReviewer.service');

/**
 * @param {import("mongoose").Document<unknown, {}, { title: string; source: "upload" | "manual"; status: "processing" | "parsed" | "failed_needs_review"; orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; currentVersionId?: import("mongoose").Types.ObjectId | null | undefined; } & import("mongoose").DefaultTimestampProps, { id: string; }, { timestamps: true; }> & Omit<{ title: string; source: "upload" | "manual"; status: "processing" | "parsed" | "failed_needs_review"; orgId: import("mongoose").Types.ObjectId; userId: import("mongoose").Types.ObjectId; currentVersionId?: import("mongoose").Types.ObjectId | null | undefined; } & import("mongoose").DefaultTimestampProps & { _id: import("mongoose").Types.ObjectId; } & { __v: number; }, "id"> & import("mongoose").HydratedDocumentOverrides<{ id: string; }>} resume
 * @param {import("mongoose").Types.ObjectId | null | undefined} version
 */
function shapeResume(resume, version) {
  return {
    id: String(resume._id),
    title: resume.title,
    status: resume.status,
    source: resume.source,
    createdAt: resume.createdAt,
    updatedAt: resume.updatedAt,
    structuredData: version ? /** @type {any} */ (version).structuredData : null,
  };
}

// The one ownership check for every resume operation. A resume that exists but
// belongs to someone else is reported as not found, so its existence is not
// revealed. (This used to be copied into each function.)
/**
 * @param {import("mongoose").Types.ObjectId} orgId
 * @param {any} userId
 * @param {import("mongoose").Types.ObjectId} resumeId
 */
async function getOwnedResume(orgId, userId, resumeId) {
  const resume = await resumeRepository.findByIdScoped(orgId, resumeId);
  if (!resume || String(resume.userId) !== String(userId)) throw ApiError.notFound('Resume');
  return resume;
}

const plain = (/** @type {{ toObject: () => any; }} */ value) => (value && typeof value.toObject === 'function' ? value.toObject() : value);

// Fast, no AI involved — saved directly, no queue. See resumeParser vs.
// reviewer/scorer comments below for why uploads take a different path.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {{ title: any; summary: any; skills: any; experience: any; education: any; }} payload
 */
async function createManualResume(orgId, userId, payload) {
  // One transaction (DATA-03): never a resume with no version, or a version with no resume.
  const { updated, version } = await transaction.run(async (session) => {
    const resume = await resumeRepository.createResume(orgId, userId, { title: payload.title, source: 'manual', status: 'processing' }, { session });
    const created = await resumeRepository.createVersion(
      orgId,
      /** @type {any} */ (resume)._id,
      {
        rawText: null,
        structuredData: {
          summary: payload.summary || '',
          skills: payload.skills,
          experience: payload.experience,
          education: payload.education,
        },
      },
      { session }
    );
    const current = await resumeRepository.setCurrentVersion(orgId, /** @type {any} */ (resume)._id, created._id, 'parsed', { session });
    return { updated: current, version: created };
  });
  // After the commit, and never able to fail it: embeddings are created in the background.
  await embeddingJobs.requestResumeVersionEmbedding(orgId, version._id, userId);
  return shapeResume(updated, version);
}

// Async by default (docs/ARCHITECTURE.md §1.4) — file parsing involves real
// I/O plus an LLM call, both slow enough that tying an HTTP request thread
// to them risks a load-balancer timeout. The controller gets back a jobId
// to hand to the client immediately; a worker does the actual work later.
//
// The file is stored once, in the UploadedFile collection (DATA-01), and only its id
// goes to the queue and the AiJob. The worker reads it, parses it, and deletes it.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {{ originalname: any; mimetype: any; size: any; buffer: string | any[]; }} file
 */
async function requestUpload(orgId, userId, file) {
  // The resume and its file are saved together or not at all.
  const { resume, stored } = await transaction.run(async (session) => {
    const created = await resumeRepository.createResume(orgId, userId, { title: file.originalname, source: 'upload', status: 'processing' }, { session });
    const saved = await uploadedFileRepository.create(orgId, { ownerUserId: userId, mimetype: file.mimetype, size: file.size ?? file.buffer.length, data: file.buffer }, { session });
    return { resume: created, stored: saved };
  });

  try {
    const { jobId } = await enqueueAiJob({
      orgId,
      type: 'resume-parse',
      queueName: QUEUE_NAMES.RESUME_PARSE,
      jobName: 'parse',
      createdBy: userId,
      payload: {
        resumeId: String(resume._id),
        userId: String(userId), // so resumeParse.processor.js can notify the right person on completion, without an extra fetch
        fileId: String(stored._id),
        mimetype: file.mimetype,
      },
    });
    return { jobId, resumeId: String(resume._id) };
  } catch (err) {
    // The job will never run (the queue refused it): do not leave the file stored or
    // the resume showing "processing" forever. Best effort; the 24 h TTL is the backstop.
    await Promise.allSettled([resumeRepository.markFailed(orgId, resume._id), uploadedFileRepository.deleteById(orgId, stored._id)]).then((results) =>
      results.filter((r) => r.status === 'rejected').forEach((r) => logger.error('upload cleanup after a failed enqueue failed', { error: r.reason?.message }))
    );
    throw err;
  }
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {{ cursor: any }} param2
 */
async function listResumes(orgId, userId, { cursor }) {
  const page = await resumeRepository.listByOrgUser(orgId, userId, { cursor });
  return {
    items: page.items.map((/** @type {{ _id: any; title: any; status: any; source: any; createdAt: any; updatedAt: any; }} */ r) => ({
      id: String(r._id),
      title: r.title,
      status: r.status,
      source: r.source,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
    nextCursor: page.nextCursor,
  };
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} resumeId
 */
async function getResume(orgId, userId, resumeId) {
  const resume = await getOwnedResume(orgId, userId, resumeId);
  return shapeResume(resume, resume.currentVersionId);
}

// Synchronous — the one exception in this module. A single cheap LLM call
// on text already in memory doesn't need the round-trip cost of polling.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} resumeId
 */
async function reviewResume(orgId, userId, resumeId) {
  const resume = await getOwnedResume(orgId, userId, resumeId);
  if (!resume.currentVersionId) throw ApiError.badRequest('This resume has no content yet');

  return resumeReviewerService.reviewResume({ structuredData: /** @type {any} */ (resume.currentVersionId).structuredData });
}

/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} resumeId
 * @param {any} targetJobId
 */
async function requestAtsScore(orgId, userId, resumeId, targetJobId) {
  const resume = await getOwnedResume(orgId, userId, resumeId);
  if (!resume.currentVersionId) throw ApiError.badRequest('This resume has no content yet');

  const { jobId } = await enqueueAiJob({
    orgId,
    type: 'ats-score',
    queueName: QUEUE_NAMES.ATS_SCORE,
    jobName: 'score',
    createdBy: userId,
    payload: { resumeId: String(resumeId), versionId: String(resume.currentVersionId._id), targetJobId },
  });

  return { jobId };
}

const EMPTY_CONTENT = { summary: '', skills: [], experience: [], education: [] };
const CONTENT_FIELDS = ['summary', 'skills', 'experience', 'education'];

// Edits never change a stored version: they write a new ResumeVersion and point
// the resume at it, so earlier versions (and anything scored against them)
// stay exactly as they were.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} resumeId
 * @param {{ [x: string]: any; title: undefined; }} updates
 */
async function updateResume(orgId, userId, resumeId, updates) {
  const resume = await getOwnedResume(orgId, userId, resumeId);
  if (resume.status === 'processing') throw ApiError.conflict('This resume is still being processed');

  const editsContent = CONTENT_FIELDS.some((field) => updates[field] !== undefined);
  /**
   * @type {{ [x: string]: any; }}
   */
  let structuredData;
  if (editsContent) {
    const current = plain(/** @type {any} */ (resume.currentVersionId)?.structuredData) || EMPTY_CONTENT;
    structuredData = { ...EMPTY_CONTENT, ...current };
    for (const field of CONTENT_FIELDS) if (updates[field] !== undefined) structuredData[field] = updates[field];
  }

  // The rename, the new version and the pointer move are one transaction (DATA-03),
  // so a half-applied edit cannot be seen.
  const { updated, version } = await transaction.run(async (session) => {
    /** @type {any} */
    let doc = resume;
    /** @type {any} */
    let ver = resume.currentVersionId;
    if (updates.title !== undefined) doc = await resumeRepository.updateTitle(orgId, resumeId, updates.title, { session });
    if (editsContent) {
      ver = await resumeRepository.createVersion(
        orgId,
        resume._id,
        {
          rawText: null, // the text of an edited resume is the edit, not the original file
          structuredData,
          security: plain(/** @type {any} */ (resume.currentVersionId)?.security),
        },
        { session }
      );
      doc = await resumeRepository.setCurrentVersion(orgId, resume._id, /** @type {any} */ (ver)._id, 'parsed', { session });
    }
    return { updated: doc, version: ver };
  });

  // A content edit wrote a new version: it gets its own embeddings (the old ones stay with the old version).
  if (editsContent) await embeddingJobs.requestResumeVersionEmbedding(orgId, version._id, userId);
  return shapeResume(updated, version);
}

// A resume an employer can still see through an application must not vanish
// from under them, so deletion is refused while one points at it.
/**
 * @param {any} orgId
 * @param {any} userId
 * @param {any} resumeId
 */
async function deleteResume(orgId, userId, resumeId) {
  await getOwnedResume(orgId, userId, resumeId);
  if (await applicationRepository.existsForResume(resumeId)) {
    throw ApiError.conflict('This resume is attached to a job application and cannot be deleted');
  }
  const versionIds = await resumeRepository.findVersionIdsByResume(orgId, resumeId);
  await transaction.run(async (session) => {
    await resumeRepository.deleteResume(orgId, resumeId, { session });
    await resumeRepository.deleteVersionsByResume(orgId, resumeId, { session });
  });
  // The vectors derived from the deleted versions go too. Derived data: a failure here is
  // logged and never undoes the deletion (the versions are already gone, so nothing can reach them).
  await embeddingJobs.deleteOwnerVectors(orgId, 'resumeVersion', versionIds);
  await auditService.record(orgId, userId, 'resume.deleted', { targetType: 'Resume', targetId: resumeId });
}

/**
 * @param {any} orgId
 * @param {any} userId
 */
async function getLatestAtsScore(orgId, userId) {
  const versionWithScore = await resumeRepository.findLatestAtsScoreForUser(orgId, userId);
  if (!versionWithScore) return null;

  return { resumeId: String(versionWithScore.resumeId), .../** @type {any} */ (versionWithScore.latestAtsScore).toObject() };
}

module.exports = {
  createManualResume,
  requestUpload,
  listResumes,
  getResume,
  updateResume,
  deleteResume,
  reviewResume,
  requestAtsScore,
  getLatestAtsScore,
};
