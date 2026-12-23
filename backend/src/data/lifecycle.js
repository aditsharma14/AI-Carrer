// What happens to each collection over time (S5). One entry per model; test/dataLifecycle.test.js fails when a model has no entry, when an
// entry names a model that no longer exists, when `ttl` disagrees with the schema's expiry index, or when a model has an expiry index
// the catalog does not declare. Who a row belongs to (owned / authored / derived) is NOT repeated here: it comes from
// modules/identity/accountData.inventory.js, so the two cannot disagree.
//
//   ttl: seconds   the model has a TTL index that expires a row that long after the indexed field
//   ttl: 'row'     the TTL index has expireAfterSeconds 0: each row carries its own expiry date (expiresAt)
//   ttl: null      no automatic expiry: the row lives until its owner or organization is deleted (see `ends`)
const DAY = 24 * 60 * 60;

module.exports = {
  AgentRun: { ttl: 30 * DAY, ends: 'expires 30 days after it started; also deleted with the account' },
  AiJob: { ttl: 'row', ends: 'expires at its own expiresAt; also deleted with the account' },
  OrgStats: { ttl: null, ends: 'derived aggregate, recomputed when stale (15 minutes); stays until the organization is deleted' },
  AuditLog: { ttl: null, ends: 'kept as the audit trail with a pseudonymous actor; NO retention limit is set (open question for the owner)' },
  CoachingGoal: { ttl: null, ends: 'deleted with the account' },
  CoachingSession: { ttl: null, ends: 'deleted with the account' },
  SkillGapReport: { ttl: null, ends: 'deleted with the account' },
  IdempotencyKey: { ttl: DAY, ends: 'expires 24 hours after creation; also deleted with the account' },
  AccountToken: { ttl: 'row', ends: 'single-use link; expires at its own expiresAt; also deleted with the account' },
  Membership: { ttl: null, ends: 'deleted with the account; removed when the organization is deleted' },
  OrgInvite: { ttl: 'row', ends: 'a signup invitation for an address with no account; expires at its own expiresAt (7 days by default), and the inviter becomes a pseudonym on account deletion' },
  Organization: { ttl: null, ends: 'kept until the organization is deleted' },
  Session: { ttl: 'row', ends: 'expires at its own expiresAt; also deleted with the account' },
  User: { ttl: null, ends: 'removed by account deletion' },
  InterviewSet: { ttl: null, ends: 'kept by the organization; the author becomes a pseudonym on account deletion' },
  MockInterviewSession: { ttl: null, ends: 'deleted with the account' },
  Application: { ttl: null, ends: 'deleted with the candidate\'s account; a recruiter\'s status changes in it become a pseudonym' },
  Job: { ttl: null, ends: 'kept by the organization; the author becomes a pseudonym on account deletion' },
  LearningRec: { ttl: null, ends: 'deleted with the account' },
  MatchResult: { ttl: null, ends: 'deleted with the candidate\'s account' },
  Notification: { ttl: null, ends: 'deleted with the account; NO age limit is set, so old notifications accumulate (open question for the owner)' },
  Feedback: { ttl: null, ends: 'deleted with the account (and with an organization that is erased); the text is also written to the application log without a name or address' },
  Outbox: { ttl: 7 * DAY, ends: 'a delivered row expires 7 days after it was sent; a pending or dead row is kept until handled' },
  Resume: { ttl: null, ends: 'deleted with the account' },
  ResumeVersion: { ttl: null, ends: 'removed with its resume' },
  UploadedFile: { ttl: 'row', ends: 'expires at its own expiresAt; also deleted with the account' },
  Embedding: { ttl: null, ends: 'removed with the resume version or job it describes' },
};
