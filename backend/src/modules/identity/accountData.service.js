const { errorMessage } = require('../../lib/errorMessage');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const ApiError = require('../../lib/ApiError');
const logger = require('../../config/logger');
const transaction = require('../../lib/transaction');
const userRepository = require('./user.repository');
const sessionCache = require('./sessionCache');
const membershipCache = require('./membershipCache');
const auditService = require('../audit/audit.service');
// Every model this file reaches by name must be registered, whatever else the process has loaded so far.
require('./accountToken.model');
require('../agentRuns/agentRun.model');
require('../aiJobs/aiJob.model');
require('../idempotency/idempotencyKey.model');
require('../audit/auditLog.model');
require('../coaching/coachingGoal.model');
require('../coaching/coachingSession.model');
require('../coaching/skillGapReport.model');
require('../interview/interviewSet.model');
require('../interview/mockInterviewSession.model');
require('../jobs/application.model');
require('../jobs/job.model');
require('../learning/learningRec.model');
require('../matching/matchResult.model');
require('../notifications/notification.model');
require('../feedback/feedback.model');
require('../resumes/resume.model');
require('../resumes/resumeVersion.model');
require('../resumes/uploadedFile.model');
require('../retrieval/embedding.model');
require('../identity/organization.model');
require('../identity/membership.model');
require('../identity/session.model');
const { OWNED } = require('./accountData.inventory');
const { withdrawEverywhere, auditWithdrawn } = require('./inviteWithdrawal');

// Account export and account deletion (DATA-02).
//
// Both start from the same thing: the person proves who they are AGAIN with their password, because a
// stolen access token must not be enough to read or destroy an account. The failure is a 403 with its
// own code (not a 401, which would make the web app try to refresh and sign out).
//
// Queries on tenant-scoped models here filter by the PERSON's id and say allowCrossTenant, the same
// documented opt-out as membershipRepository.findActiveByUserId: a person's data spans every
// organization they belong to, and every one of these filters names that one person.
const X = (/** @type {import('mongoose').ClientSession | undefined} */ session = undefined) => ({ allowCrossTenant: true, session });
const EXPORT_LIMIT = 2000;

// Looked up by name, so no document types: rows are plain objects read by field name.
/** @typedef {Promise<Record<string, any>[]> & { sort: (...a: any[]) => Chain, limit: (...a: any[]) => Chain, lean: () => Chain, select: (...a: any[]) => Chain }} Chain */
/** @typedef {{ find: (...a: any[]) => Chain, findById: (...a: any[]) => Promise<Record<string, any> | null>, countDocuments: (...a: any[]) => Promise<number>, deleteMany: (...a: any[]) => Promise<any>, deleteOne: (...a: any[]) => Promise<any>, updateMany: (...a: any[]) => Promise<any>, updateOne: (...a: any[]) => Promise<any>, schema: any }} NamedModel */
const model = (/** @type {string} */ name) => /** @type {NamedModel} */ (/** @type {unknown} */ (mongoose.model(name)));

/**
 * @param {any} userId
 * @param {string} password
 */
async function reauthenticate(userId, password) {
  const user = await userRepository.findById(userId);
  // One message whether the user is gone or the password is wrong.
  const ok = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!user || !ok) throw new ApiError(403, 'REAUTH_FAILED', 'That password is not correct.');
  return user;
}

const idStrings = (/** @type {any[]} */ docs) => docs.map((/** @type {{ _id: any; }} */ d) => String(d._id));
const oids = (/** @type {any[]} */ ids) => ids.map((/** @type {string} */ id) => new mongoose.Types.ObjectId(id));

// ---- export -----------------------------------------------------------------------------------------------
// The person's own data as one JSON document. Never included: the password hash, token hashes, other
// people's records (an application's status history names the employer's staff, so it is left out), or
// the vector embeddings (derived numbers; only their count is given).
/**
 * @param {any} userId
 * @param {any} password
 */
async function exportAccount(userId, password) {
  const user = await reauthenticate(userId, password);
  /**
   * @type {any[]}
   */
  const truncated = [];
  const list = async (/** @type {string} */ name, /** @type {mongoose._QueryFilterLooseId<Record<string, any>>} */ filter, { select, sort = { createdAt: -1 } } = /** @type {any} */ ({})) => {
    const rows = await model(name).find(filter, select, X()).sort(sort).limit(EXPORT_LIMIT + 1).lean();
    if (rows.length > EXPORT_LIMIT) {
      truncated.push(name);
      rows.pop();
    }
    return rows;
  };

  const memberships = await model('Membership').find({ userId }, null, X()).lean();
  const orgs = memberships.length ? await model('Organization').find({ _id: { $in: memberships.map((m) => m.orgId) } }, 'name').lean() : [];
  const orgName = new Map(orgs.map((o) => [String(o._id), o.name]));
  const resumes = await list('Resume', { userId });
  const versions = resumes.length ? await list('ResumeVersion', { resumeId: { $in: resumes.map((r) => r._id) } }) : [];
  const applications = await list('Application', { candidateUserId: userId });
  const jobs = applications.length ? await model('Job').find({ _id: { $in: applications.map((a) => a.jobId) } }, 'title location status', X()).lean() : [];
  const jobById = new Map(jobs.map((j) => [String(j._id), j]));
  const embeddingCount = versions.length ? await model('Embedding').countDocuments({ ownerType: 'resumeVersion', ownerId: { $in: versions.map((v) => v._id) } }, X()) : 0;

  const document = {
    format: 'ai-career-account-export/1',
    exportedAt: new Date().toISOString(),
    account: { id: String(user._id), name: user.name, email: user.email, emailVerifiedAt: user.emailVerifiedAt || null, createdAt: user.createdAt },
    memberships: memberships.map((m) => ({ organization: orgName.get(String(m.orgId)) || null, role: m.role, status: m.status, since: m.createdAt })),
    resumes: resumes.map((r) => ({
      id: String(r._id), title: r.title, source: r.source, status: r.status, createdAt: r.createdAt,
      versions: versions.filter((v) => String(v.resumeId) === String(r._id)).map((v) => ({ id: String(v._id), createdAt: v.createdAt, rawText: v.rawText, structuredData: v.structuredData, latestAtsScore: v.latestAtsScore || null })),
    })),
    applications: applications.map((a) => ({
      id: String(a._id), job: jobById.get(String(a.jobId))?.title || null, status: a.status, appliedAt: a.createdAt,
      history: (a.statusHistory || []).map((/** @type {{ from: any; to: any; at: any; }} */ h) => ({ from: h.from, to: h.to, at: h.at })),
    })),
    matchResults: (await list('MatchResult', { candidateUserId: userId })).map((m) => ({ jobId: String(m.jobId), score: m.score, matchedSkills: m.matchedSkills, gapSkills: m.gapSkills, createdAt: m.createdAt })),
    coachingGoals: await list('CoachingGoal', { userId }),
    coachingSessions: await list('CoachingSession', { userId }),
    skillGapReports: await list('SkillGapReport', { userId }),
    learningRecommendations: await list('LearningRec', { userId }),
    mockInterviews: await list('MockInterviewSession', { userId }),
    notifications: (await list('Notification', { userId })).map((n) => ({ type: n.type, message: n.message, readAt: n.readAt, createdAt: n.createdAt })),
    feedback: (/** @type {any[]} */ (await list('Feedback', { userId }))).map((f) => ({ message: f.message, rating: f.rating ?? null, page: f.page ?? null, createdAt: f.createdAt })),
    agentRuns: (await list('AgentRun', { userId })).map((r) => ({ id: String(r._id), agent: r.agent, status: r.status, input: r.input, replyPreview: r.replyPreview, startedAt: r.startedAt })),
    jobsCreated: (await list('Job', { createdBy: userId })).map((j) => ({ id: String(j._id), title: j.title, status: j.status, createdAt: j.createdAt })),
    interviewSetsCreated: (await list('InterviewSet', { createdBy: userId })).map((s) => ({ id: String(s._id), targetRole: s.targetRole, type: s.type, questions: s.questions, createdAt: s.createdAt })),
    devices: (await model('Session').find({ userId }).sort({ lastUsedAt: -1 }).limit(EXPORT_LIMIT).lean()).map((s) => ({ device: s.deviceLabel, lastUsedAt: s.lastUsedAt, signedInAt: s.createdAt, signedOut: Boolean(s.revokedAt) })),
    activityLog: (await list('AuditLog', { actorUserId: userId })).map((a) => ({ action: a.action, at: a.createdAt })),
    embeddings: { count: embeddingCount, note: 'Vectors derived from your resumes; they are removed with your account and are not exported.' },
    truncated,
  };
  await auditService.record(null, userId, 'account.exported', { targetType: 'User', targetId: userId });
  return document;
}

// ---- deletion ---------------------------------------------------------------------------------------------
// Every model that carries an orgId (so belongs to exactly one organization), except the audit trail,
// which is kept. Found from the registered models so a new tenant-scoped model is covered the day it exists.
function orgScopedModelNames() {
  return mongoose.modelNames().filter((name) => name !== 'AuditLog' && name !== 'Organization' && mongoose.model(name).schema.path('orgId'));
}

const escapeRegex = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Deletes everything of the person's inside one transaction and returns what to clean up afterwards (the work still queued in Redis).
// Throws 409 LAST_ADMIN, changing nothing, if the person is the only administrator of an organization that has other members.
/**
 * @param {Record<string, any>} user
 * @param {import('mongoose').ClientSession} session
 */
async function eraseInTransaction(user, session) {
  const userId = user._id;
  const pseudonym = new mongoose.Types.ObjectId();
  /** @type {Record<string, number>} */
  const counts = {};
  const tally = (/** @type {string} */ key, /** @type {any} */ result) => { counts[key] = (counts[key] || 0) + (result?.deletedCount ?? result?.modifiedCount ?? 0); };

  // 1. Which organizations: erased with the person (they are the only member), or only left.
  const memberships = await model('Membership').find({ userId }, null, X(session)).lean();
  await model('Organization').updateMany({ _id: { $in: memberships.map((m) => m.orgId) } }, { $inc: { membershipRevision: 1 } }, { session }); // two admins deleting at once conflict here and the second re-checks (ADR 0040)
  const erasedOrgIds = [];
  const blockers = [];
  for (const m of memberships) {
    const others = await model('Membership').find({ orgId: m.orgId, userId: { $ne: userId } }, 'role status', { session }).lean();
    if (others.length === 0) erasedOrgIds.push(m.orgId);
    else if (m.role === 'org_admin' && m.status === 'active' && !others.some((o) => o.role === 'org_admin' && o.status === 'active')) {
      const org = await model('Organization').findById(m.orgId, 'name', { session });
      blockers.push({ orgId: String(m.orgId), name: org?.name || null, otherMembers: others.length });
    }
  }
  if (blockers.length) {
    throw new ApiError(409, 'LAST_ADMIN', 'You are the only administrator of an organization that has other members. Make another member an administrator, or remove the other members, then delete your account.', { organizations: blockers });
  }

  // 2. The person's resumes, their versions and vectors, and the AI jobs and files that name them.
  const resumes = await model('Resume').find({ userId }, '_id', X(session)).lean();
  const resumeIds = idStrings(resumes);
  const versions = resumeIds.length ? await model('ResumeVersion').find({ resumeId: { $in: oids(resumeIds) } }, '_id', X(session)).lean() : [];
  const versionIds = idStrings(versions);
  const asBoth = (/** @type {string[]} */ ids) => [...ids, ...oids(ids)];
  const aiJobs = await model('AiJob').find(
    { $or: [{ createdBy: userId }, { 'payload.userId': { $in: asBoth([String(userId)]) } }, { 'payload.createdBy': { $in: asBoth([String(userId)]) } }, { 'payload.resumeId': { $in: asBoth(resumeIds) } }, { 'payload.versionId': { $in: asBoth(versionIds) } }, { 'payload.resumeVersionId': { $in: asBoth(versionIds) } }] },
    '_id', X(session)
  ).lean();
  const aiJobIds = idStrings(aiJobs);
  const notificationIds = idStrings(await model('Notification').find({ userId }, '_id', X(session)).lean());

  if (versionIds.length) {
    tally('embeddings', await model('Embedding').deleteMany({ ownerType: 'resumeVersion', ownerId: { $in: oids(versionIds) } }, X(session)));
    tally('resumeVersions', await model('ResumeVersion').deleteMany({ resumeId: { $in: oids(resumeIds) } }, X(session)));
  }
  if (aiJobIds.length) tally('aiJobs', await model('AiJob').deleteMany({ _id: { $in: oids(aiJobIds) } }, X(session)));

  // 3. Their applications, and the counters on the jobs they applied to.
  const applications = await model('Application').find({ candidateUserId: userId }, 'orgId jobId', X(session)).lean();
  const perJob = new Map();
  for (const a of applications) {
    const key = `${a.orgId}:${a.jobId}`;
    perJob.set(key, { orgId: a.orgId, jobId: a.jobId, n: (perJob.get(key)?.n || 0) + 1 });
  }
  for (const { orgId, jobId, n } of perJob.values()) {
    await model('Job').updateOne({ _id: jobId, orgId }, { $inc: { applicantCount: -n } }, { session });
  }

  const withdrawn = await withdrawEverywhere(userId, session, erasedOrgIds); // the invitations they sent, counted per organization that stays (the signup links are deleted in step 4)
  // 4. Everything else the person owns.
  for (const [name, field] of OWNED) {
    if (name === 'AiJob') continue; // done above, by id
    tally(name, await model(name).deleteMany({ [field]: userId }, X(session)));
  }

  // 5. Organizations that only this person belonged to go with them (their jobs, applications,
  //    vectors, notifications and the rest). The audit trail is kept.
  for (const orgId of erasedOrgIds) {
    for (const name of orgScopedModelNames()) tally(`org:${name}`, await model(name).deleteMany({ orgId }, { session, allowCrossTenant: true }));
    tally('organizations', await model('Organization').deleteOne({ _id: orgId }, { session }));
  }

  // 6. What the person wrote in organizations that stay: their id becomes a pseudonym. It is random and
  //    kept nowhere, so it cannot be turned back into this person, by anyone.
  await model('Job').updateMany({ createdBy: userId }, { $set: { createdBy: pseudonym } }, X(session));
  await model('InterviewSet').updateMany({ createdBy: userId }, { $set: { createdBy: pseudonym } }, X(session));
  await model('Membership').updateMany({ invitedBy: userId }, { $set: { invitedBy: pseudonym } }, X(session));
  await model('Application').updateMany({ 'statusHistory.by': userId }, { $set: { 'statusHistory.$[h].by': pseudonym } }, { ...X(session), arrayFilters: [{ 'h.by': userId }] });
  // The audit trail stays. Entries the person made lose their free-form metadata (device names, search
  // text, addresses); entries about them lose their address, and the target of a User entry is pseudonymised.
  tally('auditEntriesAnonymised', await model('AuditLog').updateMany({ actorUserId: userId }, { $set: { actorUserId: pseudonym, metadata: null } }, X(session)));
  await model('AuditLog').updateMany({ targetType: 'User', targetId: userId }, { $set: { targetId: pseudonym } }, X(session));
  await model('AuditLog').updateMany({ 'metadata.email': { $regex: `^${escapeRegex(user.email)}$`, $options: 'i' } }, { $unset: { 'metadata.email': '' } }, X(session));

  // 7. The person.
  await userRepository.deleteById(userId, { session });
  return { counts, erasedOrgIds: erasedOrgIds.map(String), aiJobIds, notificationIds, pseudonym: String(pseudonym), withdrawn };
}

// Work already waiting in Redis for the deleted person must not run later and write their data back:
// every queued job that names one of their AI jobs, notifications, organizations or their email is removed.
// A job a worker is running at this moment cannot be removed; it is counted, and its writes find no
// AiJob row and are skipped (queue/runAiJob.js). Bounded: at most PER_QUEUE_LIMIT jobs are scanned per queue.
const PER_QUEUE_LIMIT = 5000;
/**
 * @param {{ aiJobIds: any, notificationIds: any, erasedOrgIds: any, userId: any, email: string }} param0
 */
async function purgeQueuedWork({ aiJobIds, notificationIds, erasedOrgIds, userId, email }) {
  const { queues } = require('../../queue/queues');
  const ai = new Set(aiJobIds);
  const notifications = new Set(notificationIds);
  const orgs = new Set(erasedOrgIds);
  const mine = (/** @type {Record<string, any>} */ data = {}) =>
    ai.has(String(data.aiJobId)) || notifications.has(String(data.notificationId)) || orgs.has(String(data.orgId)) || String(data.userId) === String(userId) || String(data.createdBy) === String(userId) || String(data.to || '').toLowerCase() === email.toLowerCase();
  const result = { removed: 0, running: 0, scanned: 0, failed: 0 };
  for (const queue of Object.values(queues)) {
    let jobs;
    try {
      jobs = await queue.getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active', 'failed'], 0, PER_QUEUE_LIMIT - 1);
    } catch (err) {
      result.failed += 1;
      logger.error('could not read a queue while deleting an account', { queue: queue.name, error: err instanceof Error ? err.message : String(err) });
      continue;
    }
    for (const job of jobs) {
      result.scanned += 1;
      if (!mine(job.data)) continue;
      try {
        await job.remove();
        result.removed += 1;
      } catch (err) {
        // BullMQ refuses to remove a job a worker holds.
        result.running += 1;
        logger.warn('a queued job of a deleted account is running and was left', { queue: queue.name, error: errorMessage(err) });
      }
    }
  }
  return result;
}

/**
 * @param {any} userId
 * @param {any} password
 */
async function deleteAccount(userId, password) {
  const user = await reauthenticate(userId, password);
  const outcome = await membershipCache.clearAfter(() => transaction.run((session) => eraseInTransaction(user, session)));

  sessionCache.clear();
  let queue = { removed: 0, running: 0, scanned: 0, failed: 0 };
  try {
    queue = await purgeQueuedWork({ ...outcome, userId, email: user.email });
  } catch (err) {
    logger.error('queued work of a deleted account could not be purged', { error: errorMessage(err) });
  }
  await auditWithdrawn(outcome.withdrawn, outcome.pseudonym); // invite.withdrawn per organization that stays: the roles and a count
  // The only trace of the deletion: a pseudonymous actor and counts, no address, no name.
  await auditService.record(null, new mongoose.Types.ObjectId(outcome.pseudonym), 'account.deleted', {
    targetType: 'User', targetId: new mongoose.Types.ObjectId(outcome.pseudonym),
    metadata: { organizationsErased: outcome.erasedOrgIds.length, counts: outcome.counts, queue } });
  return { deleted: true, organizationsErased: outcome.erasedOrgIds.length, counts: outcome.counts, queue };
}

module.exports = { exportAccount, deleteAccount, reauthenticate };
