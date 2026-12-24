import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');

// P2-15: changing the email address needs the current password; the old address stays the sign-in address until the new one is
// confirmed from a link sent to it; the old address is told; every session ends when it changes; it is rate limited. Real HTTP,
// MongoDB and Redis. Before this, PATCH /users/me changed the address at once with no password and no confirmation, so a stolen
// session (or an open laptop) was enough to take over the account through "forgot password".
const PASSWORD = 'a-long-enough-password';

describe('changing the email address', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let counter = 0;
  const db = (name) => harness.mongoose.model(name).collection;

  async function signup(tag = 'u') {
    counter += 1;
    const email = `chg${counter}-${tag}@email-change.test`;
    const res = await harness.request('POST', '/auth/signup', { body: { name: `Person ${tag} ${counter}`, email, password: PASSWORD, organizationName: `Org-${tag}-${counter}`, role: 'seeker' } });
    expect(res.status).toBe(201);
    return { email, id: res.body.user.id, token: res.body.accessToken, cookie: res.cookies.find((c) => c.startsWith('refreshToken=')).split(';')[0] };
  }
  const login = (email, password = PASSWORD) => harness.request('POST', '/auth/login', { body: { email, password } });
  const requestChange = (token, newEmail, currentPassword = PASSWORD) => harness.request('POST', '/users/me/email', { token, body: { newEmail, currentPassword } });
  const confirm = (token) => harness.request('POST', '/auth/confirm-email-change', { body: { token } });

  async function takeMail(to, { subject } = {}) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mine = jobs.filter((j) => j.data.to === to && (!subject || j.data.subject === subject)).sort((a, b) => b.timestamp - a.timestamp);
    if (!mine.length) return null;
    devOutbox.clear();
    await processEmail(mine[0]);
    await mine[0].remove();
    const sent = devOutbox.messages().find((m) => m.to === to);
    const found = /#token=([^\s"]+)/.exec(sent.text);
    return { subject: sent.subject, text: sent.text, token: found ? decodeURIComponent(found[1]) : null };
  }
  const mailCount = async (to) => (await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500)).filter((j) => j.data.to === to).length;

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    processEmail = require('../../src/queue/processors/email.processor');
    ({ devOutbox } = require('../../src/lib/mailer'));
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    for (const queue of Object.values(queues)) await queue.obliterate({ force: true });
  });

  it('the profile update no longer changes the address at all', async () => {
    const u = await signup();
    const res = await harness.request('PATCH', '/users/me', { token: u.token, body: { email: 'someone-else@email-change.test' } });
    expect(res.status).toBe(400);
    expect((await login(u.email)).status).toBe(200);
    expect((await login('someone-else@email-change.test')).status).toBe(401);
  });

  it('a wrong password changes nothing and sends nothing', async () => {
    const u = await signup();
    const res = await requestChange(u.token, 'new-address@email-change.test', 'not-the-password');
    expect(res.status).toBe(400);
    expect(await mailCount('new-address@email-change.test')).toBe(0);
    expect((await login(u.email)).status).toBe(200);
  });

  it('the old address stays active until the new one is confirmed, then everything switches', async () => {
    const u = await signup();
    const other = await login(u.email); // a second device
    const next = 'brand-new@email-change.test';

    const asked = await requestChange(u.token, next);
    expect(asked.status).toBe(202);
    // Pending: the old address still signs in, the new one does not.
    expect((await login(u.email)).status).toBe(200);
    expect((await login(next)).status).toBe(401);

    const mail = await takeMail(next, { subject: 'Confirm your new email address' });
    expect(mail?.token).toBeTruthy();
    const done = await confirm(mail.token);
    expect(done.status).toBe(200);

    expect((await login(next)).status).toBe(200);
    expect((await login(u.email)).status).toBe(401);
    const user = await db('User').findOne({ email: next });
    expect(user.emailVerifiedAt).toBeTruthy();
    // Every session that existed before the change is over, this one and the other device.
    const refresh = await harness.request('POST', '/auth/refresh', { headers: { cookie: other.cookies.find((c) => c.startsWith('refreshToken=')).split(';')[0], 'x-requested-with': 't' } });
    expect(refresh.status).toBe(401);
    // The old address is told.
    const notice = await takeMail(u.email, { subject: 'Your email address was changed' });
    expect(notice?.text).toContain(next);
    // And it is in the audit trail.
    expect(await db('AuditLog').countDocuments({ action: 'auth.email_changed' })).toBe(1);
  });

  it('a link works once, and only for the change it was made for', async () => {
    const u = await signup();
    await requestChange(u.token, 'once@email-change.test');
    const mail = await takeMail('once@email-change.test');
    expect((await confirm(mail.token)).status).toBe(200);
    expect((await confirm(mail.token)).status).toBe(400);
    // A verify-email link is not an email-change link.
    const v = await signup('v');
    await harness.request('POST', '/auth/verify-email/resend', { token: v.token });
    const verifyMail = await takeMail(v.email);
    expect((await confirm(verifyMail.token)).status).toBe(400);
  });

  it('an address that is taken is refused up front, and again at confirmation if it was taken meanwhile', async () => {
    const a = await signup('a');
    const b = await signup('b');
    expect((await requestChange(a.token, b.email)).status).toBe(409);

    const target = 'race@email-change.test';
    expect((await requestChange(a.token, target)).status).toBe(202);
    const mail = await takeMail(target);
    await db('User').updateOne({ email: b.email }, { $set: { email: target } }); // someone else registers it first
    expect((await confirm(mail.token)).status).toBe(409);
    expect((await login(a.email)).status).toBe(200);
  });

  it('a new request replaces the earlier pending one', async () => {
    const u = await signup();
    await requestChange(u.token, 'first@email-change.test');
    const first = await takeMail('first@email-change.test');
    await requestChange(u.token, 'second@email-change.test');
    expect((await confirm(first.token)).status).toBe(400);
    const second = await takeMail('second@email-change.test');
    expect((await confirm(second.token)).status).toBe(200);
  });

  it('is rate limited per person', async () => {
    const u = await signup();
    const { maxPerHour } = require('../../src/config/env').accountTokens;
    for (let i = 0; i < maxPerHour; i += 1) expect((await requestChange(u.token, `try${i}@email-change.test`)).status).toBe(202);
    expect((await requestChange(u.token, 'one-too-many@email-change.test')).status).toBe(429);
  });
});
