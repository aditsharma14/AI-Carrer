import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUserWithOrg, insertRaw } = require('./support/factories');
const { login } = require('./support/session');

// NOTIFICATIONS (TD: the bell was a placeholder and nothing could read a notification). A person reads their own notifications across
// every organization, sees how many are unread, and marks them read; a seeker is told when a recruiter moves their application.
const PASSWORD = 'correct-horse-battery';
const DESCRIPTION = 'Build and run backend services with node.js and mongodb for our hiring product.';

describe('notifications', () => {
  let harness;
  let recruiter;
  let seekerOne;
  let seekerTwo;
  let job;
  let application;
  const db = (name) => harness.mongoose.model(name).collection;
  const list = (session, query = '') => session.request('GET', `/notifications${query}`);
  const unread = async (session) => (await session.request('GET', '/notifications/unread-count')).body.count;
  const deliver = async () => {
    const { relayOnce } = require('../../src/modules/outbox/outbox.relay');
    return relayOnce(require('../../src/modules/outbox/outbox.handlers'));
  };
  const note = (session, overrides = {}) =>
    insertRaw(harness.mongoose, 'Notification', { orgId: session.seed.organization.id, userId: session.seed.user.id, type: 'test', message: 'Hello', readAt: null, ...overrides });

  const seeker = async (name) => {
    const seed = await createUserWithOrg(harness.mongoose, { role: 'seeker', password: PASSWORD, name });
    await insertRaw(harness.mongoose, 'Resume', { orgId: seed.organization.id, userId: seed.user.id, title: 'CV', source: 'manual', status: 'parsed' });
    return { ...(await login(harness, seed)), seed };
  };

  beforeAll(async () => {
    harness = await startHarness();
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    const adminSeed = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Ada Admin' });
    recruiter = { ...(await login(harness, adminSeed)), seed: adminSeed };
    seekerOne = await seeker('Sam Seeker');
    seekerTwo = await seeker('Quinn Seeker');
    job = (await recruiter.request('POST', '/jobs', { body: { title: 'Backend engineer', location: 'Berlin', description: DESCRIPTION, status: 'open' } })).body;
    application = (await seekerOne.request('POST', `/jobs/${job.id}/apply`)).body;
  });

  describe('reading and marking read', () => {
    it("lists only the person's own notifications, newest first, with the unread count", async () => {
      await note(seekerOne, { message: 'first', createdAt: new Date('2026-12-01') });
      await note(seekerOne, { message: 'second', createdAt: new Date('2026-12-02') });
      await note(seekerTwo, { message: 'not yours' });
      const res = await list(seekerOne);
      expect(res.status).toBe(200);
      expect(res.body.items.map((n) => n.message)).toEqual(['second', 'first']);
      expect(res.body.items[0]).toEqual({ id: expect.any(String), type: 'test', message: 'second', link: null, read: false, createdAt: expect.any(String) });
      expect(await unread(seekerOne)).toBe(2);
      expect(await unread(seekerTwo)).toBe(1);
    });

    it('lists the notifications written under another of the same person’s organizations too', async () => {
      const other = await createUserWithOrg(harness.mongoose, { role: 'org_admin', password: PASSWORD, name: 'Elsewhere' });
      await insertRaw(harness.mongoose, 'Notification', { orgId: other.organization.id, userId: seekerOne.seed.user.id, type: 'test', message: 'from another org', readAt: null });
      await note(seekerOne, { message: 'from home' });
      expect((await list(seekerOne)).body.items.map((n) => n.message).sort()).toEqual(['from another org', 'from home']);
    });

    it('marks one read, only for its owner', async () => {
      const mine = await note(seekerOne);
      expect((await seekerTwo.request('POST', `/notifications/${mine._id}/read`)).status).toBe(404);
      expect(await unread(seekerOne)).toBe(1);
      expect((await seekerOne.request('POST', `/notifications/${mine._id}/read`)).status).toBe(204);
      expect(await unread(seekerOne)).toBe(0);
      expect((await seekerOne.request('POST', `/notifications/${mine._id}/read`)).status).toBe(204); // again: still fine
      expect((await list(seekerOne)).body.items[0].read).toBe(true);
    });

    it('marks all of the person’s read and nobody else’s', async () => {
      await note(seekerOne);
      await note(seekerOne);
      await note(seekerTwo);
      expect((await seekerOne.request('POST', '/notifications/read-all')).status).toBe(204);
      expect(await unread(seekerOne)).toBe(0);
      expect(await unread(seekerTwo)).toBe(1);
    });

    it('pages with a cursor, 20 at a time', async () => {
      for (let i = 0; i < 21; i++) await note(seekerOne, { message: `n${i}`, createdAt: new Date(Date.UTC(2026, 11, 1, 0, i)) });
      const first = await list(seekerOne);
      expect(first.body.items).toHaveLength(20);
      expect(first.body.nextCursor).toBeTruthy();
      const second = await list(seekerOne, `?cursor=${encodeURIComponent(first.body.nextCursor)}`);
      expect(second.body.items.map((n) => n.message)).toEqual(['n0']);
    });

    it('needs a signed-in person', async () => {
      expect((await harness.request('GET', '/notifications')).status).toBe(401);
    });
  });

  describe('telling the seeker', () => {
    it('writes a notification for the candidate when a recruiter moves the application, once per move', async () => {
      const move = (status) => recruiter.request('PATCH', `/jobs/${job.id}/applications/${application.id}/status`, { body: { status } });
      expect((await move('screening')).status).toBe(200);
      await deliver();
      let items = (await list(seekerOne)).body.items;
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ type: 'application_status', link: '/app/applications', read: false });
      expect(items[0].message).toBe('Your application to Backend engineer is now Screening.');
      expect((await move('rejected')).status).toBe(200);
      await deliver();
      await deliver(); // a second delivery pass changes nothing
      items = (await list(seekerOne)).body.items;
      expect(items.map((n) => n.message)).toEqual(['Your application to Backend engineer is now Rejected.', 'Your application to Backend engineer is now Screening.']);
      expect(await unread(seekerTwo)).toBe(0);
    });

    it('does not name the recruiter and does not notify when the move is refused', async () => {
      expect((await recruiter.request('PATCH', `/jobs/${job.id}/applications/${application.id}/status`, { body: { status: 'hired' } })).status).toBe(409);
      await deliver();
      expect((await list(seekerOne)).body.items).toEqual([]);
      expect(await db('Outbox').countDocuments({ type: 'application.status_changed' })).toBe(0);
    });

    it('the status and the event commit together', async () => {
      await recruiter.request('PATCH', `/jobs/${job.id}/applications/${application.id}/status`, { body: { status: 'screening' } });
      expect(await db('Outbox').countDocuments({ type: 'application.status_changed', status: 'pending' })).toBe(1);
    });
  });
});
