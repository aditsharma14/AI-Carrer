import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg, createMembership, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// R-22: the organization's audit log can be READ, by its administrator only, for its own organization only, a page at a time,
// filtered by actor and by action. Rows are written straight into the collection with known times so ordering and paging are exact.
const PASSWORD = 'correct-horse-battery';

describe('GET /audit-log (R-22)', () => {
  let harness;
  let oid;
  let audit;
  let orgA; // { organization } of the recruiter seed
  let orgB;
  let adminA;
  let adminB;
  let recruiterA; // a non-admin member of A
  let hiringManagerA;
  let seeker;
  let actors; // user ids in A
  let jobA;

  const asId = (id) => new (harness.mongoose.Types.ObjectId)(String(id));
  const row = (org, actor, action, minutesAgo, extra = {}) => ({
    _id: oid(),
    orgId: org === null ? null : asId(org),
    actorUserId: asId(actor),
    action,
    targetType: extra.targetType ?? null,
    targetId: extra.targetId ?? null,
    metadata: extra.metadata ?? null,
    createdAt: new Date(Date.UTC(2026, 5, 1, 12, 0, 0) - minutesAgo * 60_000),
    updatedAt: new Date(),
  });
  const get = (session, query = '', opts = {}) => session.request('GET', `/audit-log${query}`, opts);

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    oid = () => new m.Types.ObjectId();
    audit = m.connection.collection('auditlogs');

    const recruiterSeed = await createUserWithOrg(m, { role: 'recruiter', password: PASSWORD, name: 'Recruiter A' });
    orgA = recruiterSeed.organization;
    const adminASeed = { user: await createUser(m, { password: PASSWORD, name: 'Admin A' }), organization: orgA };
    await createMembership(m, { orgId: orgA.id, userId: adminASeed.user.id, role: 'org_admin' });
    const hmSeed = { user: await createUser(m, { password: PASSWORD, name: 'Manager A' }), organization: orgA };
    await createMembership(m, { orgId: orgA.id, userId: hmSeed.user.id, role: 'hiring_manager' });
    const adminBSeed = await createUserWithOrg(m, { role: 'org_admin', password: PASSWORD, name: 'Admin B' });
    orgB = adminBSeed.organization;
    const seekerSeed = await createUserWithOrg(m, { role: 'seeker', password: PASSWORD, name: 'Seeker' });

    adminA = await login(harness, adminASeed);
    recruiterA = await login(harness, recruiterSeed);
    hiringManagerA = await login(harness, hmSeed);
    adminB = await login(harness, adminBSeed);
    seeker = await login(harness, seekerSeed);
    actors = { admin: adminASeed.user.id, recruiter: recruiterSeed.user.id };

    jobA = await insertRaw(m, 'Job', { orgId: orgA.id, createdBy: recruiterSeed.user.id, title: 'Backend Engineer', location: 'Remote', description: 'Build backend services', requirements: { skills: ['go'] }, status: 'open', applicantCount: 0 });

    // org A: 120 entries, alternating actors, three actions; the sign-ins from beforeAll are account-level (no organization)
    const rows = [];
    for (let i = 0; i < 120; i += 1) {
      rows.push(row(orgA.id, i % 2 ? actors.admin : actors.recruiter, ['member.invited', 'candidate.viewed', 'org.settings_updated'][i % 3], i + 1, { targetType: 'Job', targetId: asId(jobA._id) }));
    }
    // two entries with the same time, to prove the tie is broken by id and nothing is skipped or repeated across pages
    rows.push(row(orgA.id, actors.admin, 'member.removed', 5), row(orgA.id, actors.admin, 'member.removed', 5));
    // org B: entries by B's admin, and one by a person who no longer exists
    rows.push(row(orgB.id, adminBSeed.user.id, 'member.invited', 1, { metadata: { secret: 'org-b-only' } }), row(orgB.id, oid(), 'candidate.viewed', 2));
    await audit.insertMany(rows);
    audit.expectedA = 122;
  });
  afterAll(async () => {
    await harness.stop();
  });

  it("lists the administrator's own organization, newest first, with the actor's name", async () => {
    const res = await get(adminA);
    expect(res.status).toBe(200);
    const times = res.body.items.map((e) => new Date(e.at).getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(res.body.items[0]).toMatchObject({ action: 'member.invited', targetType: 'Job', targetId: String(jobA._id) });
    expect(res.body.items.map((e) => e.actorName)).toContain('Recruiter A');
    expect(Object.keys(res.body.items[0]).sort()).toEqual(['action', 'actorName', 'actorUserId', 'at', 'id', 'metadata', 'targetId', 'targetType']);
  });

  it('never contains another organization or an account-level event', async () => {
    const all = [];
    let cursor = '';
    do {
      const res = await get(adminA, `?limit=100${cursor ? `&cursor=${cursor}` : ''}`);
      all.push(...res.body.items);
      cursor = res.body.nextCursor || '';
    } while (cursor);
    expect(all).toHaveLength(audit.expectedA);
    const ownIds = new Set((await audit.find({ orgId: asId(orgA.id) }).toArray()).map((r) => String(r._id)));
    expect(all.every((e) => ownIds.has(e.id))).toBe(true);
    expect(JSON.stringify(all)).not.toContain('org-b-only');
    expect(all.some((e) => e.action === 'auth.login')).toBe(false);
  });

  describe('pagination', () => {
    it('pages through everything exactly once, in order, whatever the page size', async () => {
      for (const size of [7, 50, 100]) {
        const seen = [];
        let cursor = '';
        let pages = 0;
        do {
          const res = await get(adminA, `?limit=${size}${cursor ? `&cursor=${cursor}` : ''}`);
          expect(res.status).toBe(200);
          expect(res.body.items.length).toBeLessThanOrEqual(size);
          seen.push(...res.body.items);
          cursor = res.body.nextCursor || '';
          pages += 1;
        } while (cursor);
        expect(seen).toHaveLength(audit.expectedA);
        expect(new Set(seen.map((e) => e.id)).size).toBe(audit.expectedA); // none repeated, including the two entries with the same time
        expect(pages).toBe(Math.ceil(audit.expectedA / size));
      }
    });

    it('the default page is 50 and carries a cursor', async () => {
      const res = await get(adminA);
      expect(res.body.items).toHaveLength(50);
      expect(typeof res.body.nextCursor).toBe('string');
    });

    it('refuses a limit out of range and a cursor that is not one', async () => {
      expect((await get(adminA, '?limit=0')).status).toBe(400);
      expect((await get(adminA, '?limit=101')).status).toBe(400);
      expect((await get(adminA, '?limit=abc')).status).toBe(400);
      expect((await get(adminA, '?cursor=not-a-cursor')).status).toBe(400);
    });
  });

  describe('filters', () => {
    it('by actor', async () => {
      const res = await get(adminA, `?actor=${actors.recruiter}&limit=100`);
      expect(res.status).toBe(200);
      expect(res.body.items.length).toBeGreaterThan(0);
      expect(res.body.items.every((e) => e.actorUserId === String(actors.recruiter) && e.actorName === 'Recruiter A')).toBe(true);
    });

    it('by action', async () => {
      const res = await get(adminA, '?action=member.removed');
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items.every((e) => e.action === 'member.removed')).toBe(true);
    });

    it('by actor and action together', async () => {
      const res = await get(adminA, `?actor=${actors.admin}&action=member.invited&limit=100`);
      expect(res.body.items.length).toBeGreaterThan(0);
      expect(res.body.items.every((e) => e.actorUserId === String(actors.admin) && e.action === 'member.invited')).toBe(true);
    });

    it('a filter that matches nothing is an empty page, not an error', async () => {
      const res = await get(adminA, `?actor=${oid()}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ items: [], nextCursor: null });
    });

    it('refuses a filter that is not shaped like an id or an action', async () => {
      expect((await get(adminA, '?actor=not-an-id')).status).toBe(400);
      expect((await get(adminA, '?action=Member.Invited')).status).toBe(400);
      // Express 5 does not parse bracket syntax into objects, so an operator never reaches the query: the key is unknown and ignored.
      // Assert that, not a refusal: the answer is exactly the unfiltered page, so nothing was evaluated.
      const plain = (await get(adminA)).body;
      expect((await get(adminA, '?actor[$ne]=x')).body).toEqual(plain);
      expect((await get(adminA, '?action[$ne]=x')).body).toEqual(plain);
    });
  });

  describe('who may read it', () => {
    it('refuses every role but org_admin, with no data', async () => {
      for (const [who, session] of [['recruiter', recruiterA], ['hiring manager', hiringManagerA], ['seeker', seeker]]) {
        const res = await get(session);
        expect(res.status, who).toBe(403);
        expect(JSON.stringify(res.body), who).not.toContain('member.invited');
      }
    });

    it('refuses a request with no sign-in', async () => {
      const res = await harness.request('GET', '/audit-log', {});
      expect(res.status).toBe(401);
    });
  });

  describe('another organization (cross-tenant)', () => {
    it("an administrator of A cannot read B's log by naming B's organization", async () => {
      const res = await get(adminA, '', { orgId: orgB.id });
      expect([403, 404]).toContain(res.status);
      expect(JSON.stringify(res.body)).not.toContain('org-b-only');
    });

    it("an administrator of A filtering by B's administrator gets nothing of B", async () => {
      const bAdmin = (await audit.findOne({ orgId: asId(orgB.id), action: 'member.invited' })).actorUserId;
      const res = await get(adminA, `?actor=${bAdmin}`);
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
    });

    it("B's administrator sees B's entries and none of A's", async () => {
      const res = await get(adminB);
      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(2);
      expect(res.body.items.map((e) => e.action).sort()).toEqual(['candidate.viewed', 'member.invited']);
      expect(res.body.items.every((e) => e.targetId === null)).toBe(true);
    });

    it('an entry by a person who no longer exists keeps its pseudonymous id and has no name', async () => {
      const res = await get(adminB, '?action=candidate.viewed');
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].actorName).toBeNull();
      expect(res.body.items[0].actorUserId).toMatch(/^[0-9a-f]{24}$/);
    });
  });

  it('shows an action taken over HTTP: a recruiter viewing the candidate list appears for the administrator', async () => {
    const before = (await get(adminA, '?action=candidate.list_viewed')).body.items.length;
    const view = await recruiterA.request('GET', `/jobs/${jobA._id}/candidates`);
    expect(view.status).toBe(200);
    const res = await get(adminA, '?action=candidate.list_viewed');
    expect(res.body.items).toHaveLength(before + 1);
    expect(res.body.items[0]).toMatchObject({ action: 'candidate.list_viewed', actorName: 'Recruiter A', targetType: 'Job', targetId: String(jobA._id) });
  });
});
