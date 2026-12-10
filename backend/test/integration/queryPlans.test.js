import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ObjectId } = require('mongodb');
const { startHarness } = require('./support/harness');

// Task 12: the hot tenant-scoped queries must be answered from an index, on a real MongoDB with real data volume.
// A planner on an empty collection can answer with EOF, so each collection is seeded (native driver) with 400 documents
// spread over 20 orgs before its plan is read. The assertion is on the WINNING plan: an IXSCAN, no COLLSCAN, and (where the
// query sorts) no in-memory SORT stage.
const ORGS = Array.from({ length: 20 }, (_, i) => `org${i}`);
const QUERIES = [
  { model: '../../src/modules/audit/auditLog.model', name: 'audit log page', filter: { orgId: 'org3' }, sort: { createdAt: -1, _id: -1 } },
  { model: '../../src/modules/aiJobs/aiJob.model', name: 'ai jobs by status and type', filter: { orgId: 'org3', status: 'queued', type: 'parse' } },
  { model: '../../src/modules/agentRuns/agentRun.model', name: 'agent runs of a user', filter: { orgId: 'org3', userId: 'u3' }, sort: { startedAt: -1 } },
  { model: '../../src/modules/resumes/resume.model', name: 'resumes of a user', filter: { orgId: 'org3', userId: 'u3' }, sort: { createdAt: -1 } },
  { model: '../../src/modules/resumes/resumeVersion.model', name: 'versions of a resume', filter: { orgId: 'org3', resumeId: 'r3' }, sort: { createdAt: -1 } },
  { model: '../../src/modules/jobs/job.model', name: 'open jobs of an org', filter: { orgId: 'org3', status: 'open' }, sort: { createdAt: -1 } },
  { model: '../../src/modules/jobs/application.model', name: 'applications of a job', filter: { orgId: 'org3', jobId: 'j3', status: 'applied' } },
  { model: '../../src/modules/matching/matchResult.model', name: 'ranked matches of a job', filter: { orgId: 'org3', jobId: 'j3' }, sort: { score: -1 } },
  { model: '../../src/modules/notifications/notification.model', name: 'notifications of a user', filter: { orgId: 'org3', userId: 'u3' }, sort: { createdAt: -1 } },
  { model: '../../src/modules/coaching/coachingSession.model', name: 'coaching sessions of a user', filter: { orgId: 'org3', userId: 'u3' }, sort: { createdAt: -1 } },
  { model: '../../src/modules/identity/membership.model', name: 'membership of a user in an org', filter: { orgId: 'org3', userId: 'u3' } },
  { model: '../../src/modules/audit/auditLog.model', name: 'audit log filtered by actor', filter: { orgId: 'org3', actorUserId: 'u3' }, sort: { createdAt: -1, _id: -1 } },
  { model: '../../src/modules/audit/auditLog.model', name: 'audit log filtered by action', filter: { orgId: 'org3', action: 'login' }, sort: { createdAt: -1, _id: -1 } },
  { model: '../../src/modules/audit/auditLog.model', name: 'audit log second page (cursor)', filter: { orgId: 'org3', $or: [{ createdAt: { $lt: new Date() } }, { createdAt: new Date(), _id: { $lt: new ObjectId() } }] }, sort: { createdAt: -1, _id: -1 } },
  { model: '../../src/modules/audit/auditLog.model', name: 'audit log by actor, second page (cursor)', filter: { orgId: 'org3', actorUserId: 'u3', $or: [{ createdAt: { $lt: new Date() } }, { createdAt: new Date(), _id: { $lt: new ObjectId() } }] }, sort: { createdAt: -1, _id: -1 } },
  { model: '../../src/modules/audit/auditLog.model', name: 'audit log by action, second page (cursor)', filter: { orgId: 'org3', action: 'login', $or: [{ createdAt: { $lt: new Date() } }, { createdAt: new Date(), _id: { $lt: new ObjectId() } }] }, sort: { createdAt: -1, _id: -1 } },
];

const stages = (plan, out = []) => {
  if (!plan || typeof plan !== 'object') return out;
  if (plan.stage) out.push(plan.stage);
  for (const v of Object.values(plan)) if (v && typeof v === 'object') stages(v, out);
  return out;
};

describe('query plans on a real MongoDB (task 12)', () => {
  let harness;
  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });

  for (const q of QUERIES) {
    it(`${q.name}: index scan, no collection scan, no in-memory sort`, async () => {
      const Model = require(q.model);
      await Model.init(); // indexes are built before the plan is read
      const col = Model.collection;
      const docs = Array.from({ length: 400 }, (_, i) => ({
        orgId: ORGS[i % 20], userId: `u${i % 20}`, resumeId: `r${i % 20}`, jobId: `j${i % 20}`, status: i % 2 ? 'open' : 'queued',
        type: 'parse', createdAt: new Date(Date.now() - i * 1000), startedAt: new Date(Date.now() - i * 1000), score: i % 100, actorUserId: `u${i % 20}`, action: i % 2 ? 'login' : 'logout',
      }));
      await col.insertMany(docs, { ordered: false }).catch(() => {}); // unique indexes may reject some synthetic rows; the plan does not depend on them
      let cursor = col.find(q.filter);
      if (q.sort) cursor = cursor.sort(q.sort);
      const plan = await cursor.explain('queryPlanner');
      const names = stages(plan.queryPlanner.winningPlan);
      expect(names, JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');
      expect(names).not.toContain('COLLSCAN');
      if (q.sort) expect(names).not.toContain('SORT');
    });
  }
});
