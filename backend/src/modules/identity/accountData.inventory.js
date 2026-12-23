// Where one person's data lives (DATA-02). Account export reads it, account deletion removes or
// anonymises it, and test/accountDataInventory.test.js fails if any model gains a field that points
// at a User and that field is not listed here, so a new feature cannot quietly leave personal data
// behind. Add the field to the right list when that test fails.

// Rows that BELONG to the person. Deleted with the account, exported on request. [model, field]
const OWNED = [
  ['Resume', 'userId'],
  ['CoachingGoal', 'userId'],
  ['CoachingSession', 'userId'],
  ['SkillGapReport', 'userId'],
  ['LearningRec', 'userId'],
  ['MockInterviewSession', 'userId'],
  ['Notification', 'userId'],
  ['Feedback', 'userId'],
  ['AgentRun', 'userId'],
  ['Application', 'candidateUserId'], // their applications, held by the employer's organization
  ['MatchResult', 'candidateUserId'],
  ['UploadedFile', 'ownerUserId'],
  ['AiJob', 'createdBy'],
  ['IdempotencyKey', 'userId'], // stored responses of their keyed requests (24 h)
  ['Membership', 'userId'],
  ['Session', 'userId'],
  ['AccountToken', 'userId'],
];

// Rows an organization keeps that the person AUTHORED. They stay (they are the organization's
// records), and the person's id in them is replaced by a pseudonym. [model, field]
const AUTHORED = [
  ['Job', 'createdBy'],
  ['InterviewSet', 'createdBy'],
  ['Membership', 'invitedBy'], // on OTHER people's memberships
  ['OrgInvite', 'invitedBy'], // on invitations to addresses that had no account; the invited address itself is not a User and the row expires
  ['Application', 'statusHistory.by'], // a recruiter's status changes on someone else's application
  ['AuditLog', 'actorUserId'], // kept as the audit trail, with a pseudonymous actor and no free-form metadata
];

// Held through something else: removed with the owner, never reachable by a user id.
//   ResumeVersion  via Resume.     Embedding  via ResumeVersion (ownerType 'resumeVersion').
const DERIVED = ['ResumeVersion', 'Embedding'];

module.exports = { OWNED, AUTHORED, DERIVED };
