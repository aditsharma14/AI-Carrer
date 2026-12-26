// Test data helpers. They write through the native MongoDB driver
// (`Model.collection`), not through Mongoose queries, so seeding and reading
// back never run the tenant plugin. That keeps a failure in a test attributable
// to the code under test and not to the harness (TEN-01 breaks every Mongoose
// query on a tenant-scoped model).
const bcrypt = require('../../../src/modules/identity/passwordHash');

const DEFAULT_PASSWORD = 'correct-horse-battery';
// Cost 4 keeps seeding fast. The app's own signup still hashes at its real
// cost (12), so the production path stays exercised by the HTTP tests.
const SEED_BCRYPT_COST = 4;

let counter = 0;
const unique = (prefix) => `${prefix}-${Date.now().toString(36)}-${++counter}`;

async function createUser(mongoose, overrides = {}) {
  const now = new Date();
  const doc = {
    name: overrides.name || 'Test User',
    email: (overrides.email || `${unique('user')}@example.test`).toLowerCase(),
    passwordHash: await bcrypt.hash(overrides.password || DEFAULT_PASSWORD, SEED_BCRYPT_COST),
    ...(overrides.emailVerified ? { emailVerifiedAt: now } : {}),
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await mongoose.connection.collection('users').insertOne(doc);
  return { id: insertedId, email: doc.email, password: overrides.password || DEFAULT_PASSWORD };
}

async function createOrganization(mongoose, overrides = {}) {
  const now = new Date();
  const doc = {
    name: overrides.name || unique('Org'),
    plan: 'free',
    settings: { allowSeekerSelfSignup: true },
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await mongoose.connection.collection('organizations').insertOne(doc);
  return { id: insertedId, name: doc.name };
}

async function createMembership(mongoose, { orgId, userId, role = 'org_admin', status = 'active' }) {
  const now = new Date();
  const doc = { orgId, userId, role, status, invitedBy: null, createdAt: now, updatedAt: now };
  const { insertedId } = await mongoose.connection.collection('memberships').insertOne(doc);
  return { id: insertedId, orgId, userId, role, status };
}

// A user who already belongs to a fresh organization.
async function createUserWithOrg(mongoose, { role = 'org_admin', ...userOverrides } = {}) {
  const user = await createUser(mongoose, userOverrides);
  const organization = await createOrganization(mongoose);
  const membership = await createMembership(mongoose, { orgId: organization.id, userId: user.id, role });
  return { user, organization, membership };
}

// Reads a membership straight from the database (native driver) so a test can
// confirm the data exists independently of the code path being tested.
function findMembershipRaw(mongoose, filter) {
  return mongoose.connection.collection('memberships').findOne(filter);
}

// Native-driver insert into a registered model's own collection, with the
// timestamps Mongoose would have added. Needs the app's models loaded (the
// harness loads the app).
async function insertRaw(mongoose, modelName, doc) {
  const now = new Date();
  const full = { createdAt: now, updatedAt: now, ...doc };
  const { insertedId } = await mongoose.model(modelName).collection.insertOne(full);
  return { _id: insertedId, ...full };
}

// One of every id-addressable, tenant-scoped record that has an HTTP endpoint,
// all owned by `userId` in `orgId`. Text fields carry a recognisable marker so
// a test can prove it never appears in another tenant's response. `candidate`
// ({ user, organization }) applies to the job from their own tenant.
async function seedTenantData(mongoose, { orgId, userId, candidate, marker }) {
  const version = await insertRaw(mongoose, 'ResumeVersion', {
    orgId,
    resumeId: null, // set below, once the resume exists
    rawText: null,
    structuredData: { summary: `${marker} resume summary`, skills: ['go'], experience: [], education: [] },
    security: { suspicious: false, rules: [], redactions: 0, droppedSkills: [] },
  });
  const resume = await insertRaw(mongoose, 'Resume', {
    orgId,
    userId,
    title: `${marker} resume`,
    source: 'manual',
    status: 'parsed',
    currentVersionId: version._id,
  });
  await mongoose.model('ResumeVersion').collection.updateOne({ _id: version._id }, { $set: { resumeId: resume._id } });

  const job = await insertRaw(mongoose, 'Job', {
    orgId,
    createdBy: userId,
    title: `${marker} job`,
    location: 'Remote',
    employmentType: 'full_time',
    description: `${marker} job description for a backend engineer`,
    requirements: { skills: ['go'] },
    status: 'draft', // not open, so no cross-tenant seeker path can see it
    applicantCount: 1,
  });

  const application = await insertRaw(mongoose, 'Application', {
    orgId,
    jobId: job._id,
    candidateUserId: candidate.user.id,
    candidateOrgId: candidate.organization.id,
    resumeId: resume._id, // the candidate's own resume is not needed by these tests
    status: 'applied',
  });
  const matchResult = await insertRaw(mongoose, 'MatchResult', {
    orgId,
    jobId: job._id,
    applicationId: application._id,
    candidateUserId: candidate.user.id,
    score: 80,
    matchedSkills: ['go'],
    gapSkills: [],
    rank: 1,
  });

  const coachingSession = await insertRaw(mongoose, 'CoachingSession', {
    orgId,
    userId,
    messages: [{ role: 'user', text: `${marker} coaching question`, createdAt: new Date() }],
  });

  const interviewSet = await insertRaw(mongoose, 'InterviewSet', {
    orgId,
    createdBy: userId,
    targetRole: `${marker} role`,
    jobId: null,
    type: 'behavioral',
    questions: [
      { question: `${marker} question one`, rationale: '' },
      { question: `${marker} question two`, rationale: '' },
    ],
  });
  const mockSession = await insertRaw(mongoose, 'MockInterviewSession', {
    orgId,
    userId,
    interviewSetId: interviewSet._id,
    targetRole: `${marker} role`,
    status: 'in_progress',
    transcript: [{ role: 'assistant', text: `${marker} question one` }],
    totalQuestions: 2,
    currentQuestionIndex: 0,
    feedback: null,
  });

  const aiJob = await insertRaw(mongoose, 'AiJob', {
    orgId,
    type: 'resume-parse',
    status: 'done',
    createdBy: userId,
    payload: {},
    result: { note: `${marker} ai result` },
    error: null,
    attempts: 1,
  });

  return { resume, version, job, application, matchResult, coachingSession, interviewSet, mockSession, aiJob };
}

module.exports = {
  DEFAULT_PASSWORD,
  createUser,
  createOrganization,
  createMembership,
  createUserWithOrg,
  findMembershipRaw,
  insertRaw,
  seedTenantData,
};
