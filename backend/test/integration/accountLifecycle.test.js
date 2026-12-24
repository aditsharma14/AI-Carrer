import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { insertRaw } = require('./support/factories');

// AUTH-01 and DATA-02 over real HTTP, real MongoDB and real Redis: email verification, password reset, account
// export and account deletion. Runs in all three CI modes (AI-service flags off, on with the service up, on with
// it down); none of it touches the AI service.
const PASSWORD = 'a-long-enough-password';
const NEW_PASSWORD = 'a-brand-new-password-1';

describe('account lifecycle: verification, reset, export and deletion', () => {
  let harness;
  let ObjectId;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let counter = 0;
  const db = (name) => harness.mongoose.model(name).collection;

  async function signup(role = 'seeker', tag = 'u') {
    counter += 1;
    const email = `acct${counter}-${tag}@lifecycle.test`;
    const name = `Person-${tag}-${counter}-zq`;
    const res = await harness.request('POST', '/auth/signup', { body: { name, email, password: PASSWORD, organizationName: `Org-${tag}-${counter}`, role } });
    expect(res.status).toBe(201);
    const oid = new ObjectId(res.body.user.id);
    const membership = await db('Membership').findOne({ userId: oid });
    return { email, name, id: res.body.user.id, oid, orgId: membership.orgId, token: res.body.accessToken, cookie: res.cookies.find((c) => c.startsWith('refreshToken=')).split(';')[0] };
  }
  const login = (email, password) => harness.request('POST', '/auth/login', { body: { email, password } });
  const me = (token) => harness.request('GET', '/auth/me', { token });

  // Runs the queued email for `to` the way a worker would (the real email processor, which sends through the dev
  // transport) and returns what was "sent". Null when nothing is queued for that address.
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
  const forgot = (email) => harness.request('POST', '/auth/forgot-password', { body: { email } });
  const reset = (token, password = NEW_PASSWORD) => harness.request('POST', '/auth/reset-password', { body: { token, password } });
  const verify = (token) => harness.request('POST', '/auth/verify-email', { body: { token } });

  beforeAll(async () => {
    harness = await startHarness();
    ObjectId = harness.mongoose.Types.ObjectId;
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

  // ------------------------------------------------------------------------------------------------ password reset
  describe('password reset', () => {
    it('happy path: a link by email, a new password, every session ended, the old password dead', async () => {
      const u = await signup();
      const second = await login(u.email, PASSWORD); // a second device
      expect(second.status).toBe(200);
      await takeMail(u.email); // the verification mail from signup, out of the way

      const asked = await forgot(u.email);
      expect(asked.status).toBe(202);
      const mail = await takeMail(u.email, { subject: 'Reset your password' });
      expect(mail.token).toMatch(new RegExp(`^${u.id}\\.[A-Za-z0-9_-]{43}$`));
      expect(mail.text).toMatch(/\/reset-password#token=/);

      const done = await reset(mail.token);
      expect(done.status).toBe(200);

      expect((await login(u.email, PASSWORD)).status).toBe(401);
      expect((await login(u.email, NEW_PASSWORD)).status).toBe(200);
      // Both earlier sessions are over: access tokens and refresh cookies alike.
      expect((await me(u.token)).status).toBe(401);
      expect((await me(second.body.accessToken)).status).toBe(401);
      expect((await harness.request('POST', '/auth/refresh', { headers: { cookie: u.cookie, 'x-requested-with': 't' } })).status).toBe(401);
      // The owner is told, and a reset proves the mailbox, so the address now counts as verified.
      expect(await takeMail(u.email, { subject: 'Your password was changed' })).not.toBeNull();
      expect((await me((await login(u.email, NEW_PASSWORD)).body.accessToken)).body.emailVerified).toBe(true);
      expect(await db('AuditLog').countDocuments({ actorUserId: u.oid, action: 'auth.password_reset' })).toBe(1);
    });

    it('stores only a hash: nothing in the database can be turned into a working link', async () => {
      const u = await signup();
      await forgot(u.email);
      const mail = await takeMail(u.email, { subject: 'Reset your password' });
      const secret = mail.token.split('.')[1];
      const rows = await db('AccountToken').find({ userId: u.oid, purpose: 'reset_password' }).toArray();
      expect(rows).toHaveLength(1);
      expect(JSON.stringify(rows)).not.toContain(secret);
      expect(rows[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
      expect((await db('AccountToken').indexes()).find((i) => i.key.expiresAt === 1)?.expireAfterSeconds).toBe(0);
    });

    it('a link works once: the second use is refused and changes nothing', async () => {
      const u = await signup();
      await forgot(u.email);
      const { token } = await takeMail(u.email, { subject: 'Reset your password' });
      expect((await reset(token, NEW_PASSWORD)).status).toBe(200);
      const again = await reset(token, 'attacker-chosen-password');
      expect(again.status).toBe(400);
      expect(again.body.code).toBe('INVALID_TOKEN');
      expect((await login(u.email, NEW_PASSWORD)).status).toBe(200);
      expect((await login(u.email, 'attacker-chosen-password')).status).toBe(401);
    });

    it('two simultaneous uses of one link: exactly one succeeds', async () => {
      const u = await signup();
      await forgot(u.email);
      const { token } = await takeMail(u.email, { subject: 'Reset your password' });
      const results = await Promise.all([reset(token, 'first-simultaneous-password'), reset(token, 'second-simultaneous-password')]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
    });

    it('an expired link is refused', async () => {
      const u = await signup();
      await forgot(u.email);
      const { token } = await takeMail(u.email, { subject: 'Reset your password' });
      await db('AccountToken').updateMany({ userId: u.oid }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const res = await reset(token);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_TOKEN');
      expect((await login(u.email, NEW_PASSWORD)).status).toBe(401);
    });

    it('a tampered link is refused, whatever was changed, with one and the same answer', async () => {
      const a = await signup('seeker', 'a');
      const b = await signup('seeker', 'b');
      await forgot(a.email);
      const { token } = await takeMail(a.email, { subject: 'Reset your password' });
      const [id, secret] = token.split('.');
      const flip = (s) => s.slice(0, -1) + (s.endsWith('A') ? 'B' : 'A');
      const tampered = [`${id}.${flip(secret)}`, `${id}.${secret.slice(1)}`, `${id}.${secret}x`, `${b.id}.${secret}`, `${id.slice(0, -1)}${id.endsWith('0') ? '1' : '0'}.${secret}`, secret, id, `${id}.`, 'not a token', '{"$gt":""}.' + secret];
      const answers = [];
      for (const bad of tampered) {
        const res = await reset(bad);
        expect([400], bad).toContain(res.status);
        answers.push(JSON.stringify({ status: res.status, code: res.body.code, message: res.body.message }));
      }
      expect(new Set(answers).size).toBe(1);
      // Nobody's password moved, and the real link still works.
      expect((await login(a.email, PASSWORD)).status).toBe(200);
      expect((await login(b.email, PASSWORD)).status).toBe(200);
      expect((await reset(token)).status).toBe(200);
    });

    it("wrong user: one person's link cannot change another person's password, even when signed in as them", async () => {
      const a = await signup('seeker', 'a');
      const b = await signup('seeker', 'b');
      await forgot(a.email);
      const { token } = await takeMail(a.email, { subject: 'Reset your password' });
      // B, signed in, presents A's link: it can only ever act on A, and B stays untouched.
      const asB = await harness.request('POST', '/auth/reset-password', { token: b.token, body: { token, password: 'changed-by-the-link-holder' } });
      expect(asB.status).toBe(200);
      expect((await login(b.email, PASSWORD)).status).toBe(200);
      expect((await login(a.email, 'changed-by-the-link-holder')).status).toBe(200);
    });

    it('a newer link replaces the older one', async () => {
      const u = await signup();
      await forgot(u.email);
      const first = await takeMail(u.email, { subject: 'Reset your password' });
      await forgot(u.email);
      const second = await takeMail(u.email, { subject: 'Reset your password' });
      expect((await reset(first.token)).status).toBe(400);
      expect((await reset(second.token)).status).toBe(200);
    });

    it('a successful reset spends every other unused reset link', async () => {
      const u = await signup();
      await forgot(u.email);
      const { token } = await takeMail(u.email, { subject: 'Reset your password' });
      // A second, still-unused token for the same person (inserted as an earlier request would have left it).
      const { issue } = require('../../src/modules/identity/accountToken.service');
      const other = await issue({ userId: u.oid, purpose: 'reset_password' });
      // issuing it already spent `token`; put `token` back to unused to test the reset path, not the issue path.
      await db('AccountToken').updateMany({ userId: u.oid, usedAt: { $ne: null } }, { $set: { usedAt: null } });
      expect((await reset(other, 'one-more-new-password-9')).status).toBe(200);
      expect((await reset(token, 'attackers-new-password-9')).status).toBe(400);
    });

    it('enforces the password rules on the new password', async () => {
      const u = await signup();
      await forgot(u.email);
      const { token } = await takeMail(u.email, { subject: 'Reset your password' });
      expect((await reset(token, 'short')).status).toBe(400);
      expect((await reset(token, 'x'.repeat(73))).status).toBe(400);
      expect((await reset(token)).status).toBe(200); // the refused attempts did not spend the link
    });

    it('the reset link is single-purpose: a verification link cannot reset a password and the reverse', async () => {
      const u = await signup();
      const verification = await takeMail(u.email, { subject: 'Confirm your email address' });
      expect((await reset(verification.token)).status).toBe(400);
      await forgot(u.email);
      const resetMail = await takeMail(u.email, { subject: 'Reset your password' });
      expect((await verify(resetMail.token)).status).toBe(400);
    });
  });

  // ------------------------------------------------------------------------------------------------ enumeration
  describe('forgot password does not reveal who has an account', () => {
    it('a known and an unknown address get the same status, body and headers that matter; only the known one gets mail', async () => {
      const u = await signup();
      await takeMail(u.email);
      const known = await forgot(u.email);
      const unknown = await forgot('nobody-at-all@lifecycle.test');
      expect(known.status).toBe(202);
      expect(unknown.status).toBe(known.status);
      expect(unknown.body).toEqual(known.body);
      expect(await mailCount(u.email)).toBe(1);
      expect(await mailCount('nobody-at-all@lifecycle.test')).toBe(0);
      expect(await db('AccountToken').countDocuments({})).toBe(2); // signup's verification + this reset; none for the stranger
    });

    it('takes the same time for both (within 20%) over 12 requests each', async () => {
      const u = await signup();
      const time = async (email) => {
        const t = process.hrtime.bigint();
        await forgot(email);
        return Number(process.hrtime.bigint() - t) / 1e6;
      };
      const known = [];
      const unknown = [];
      for (let i = 0; i < 12; i += 1) {
        known.push(await time(u.email));
        unknown.push(await time(`ghost-${i}@lifecycle.test`));
      }
      const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const [k, g] = [mean(known), mean(unknown)];
      expect(Math.abs(k - g) / Math.max(k, g), `known ${k.toFixed(0)} ms, unknown ${g.toFixed(0)} ms`).toBeLessThan(0.2);
    }, 60_000);

    it('a malformed address is a plain 400 that says nothing about accounts; the hourly limit is silent', async () => {
      expect((await forgot('not-an-email')).status).toBe(400);
      const u = await signup();
      await takeMail(u.email);
      for (let i = 0; i < 5; i += 1) expect((await forgot(u.email)).status).toBe(202); // the same answer every time
      expect(await db('AccountToken').countDocuments({ userId: u.oid, purpose: 'reset_password' })).toBe(3); // the limit, not an error
      expect(await mailCount(u.email)).toBe(3);
    }, 60_000);
  });

  // ------------------------------------------------------------------------------------------------ verification
  describe('email verification', () => {
    it('signup sends a link; opening it verifies the address once', async () => {
      const u = await signup();
      expect((await me(u.token)).body.emailVerified).toBe(false);
      const mail = await takeMail(u.email, { subject: 'Confirm your email address' });
      expect(mail.token).toMatch(new RegExp(`^${u.id}\\.`));
      expect((await verify(mail.token)).status).toBe(200);
      expect((await me(u.token)).body.emailVerified).toBe(true);
      expect((await verify(mail.token)).status).toBe(400); // single use
      expect(await db('AuditLog').countDocuments({ actorUserId: u.oid, action: 'auth.email_verified' })).toBe(1);
    });

    it("wrong user: A's link verifies A only; tampering and expiry are refused", async () => {
      const a = await signup('seeker', 'a');
      const b = await signup('seeker', 'b');
      const { token } = await takeMail(a.email, { subject: 'Confirm your email address' });
      const [id, secret] = token.split('.');
      expect((await verify(`${b.id}.${secret}`)).status).toBe(400);
      expect((await verify(`${id}.${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}`)).status).toBe(400);
      expect((await me(b.token)).body.emailVerified).toBe(false);
      await db('AccountToken').updateMany({ userId: a.oid }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await verify(token)).status).toBe(400);
      expect((await me(a.token)).body.emailVerified).toBe(false);
    });

    it('resend: needs a session, sends a fresh link that replaces the old one, is limited per hour, and is a no-op once verified', async () => {
      const u = await signup();
      expect((await harness.request('POST', '/auth/verify-email/resend')).status).toBe(401);
      const first = await takeMail(u.email, { subject: 'Confirm your email address' });
      const resent = await harness.request('POST', '/auth/verify-email/resend', { token: u.token });
      expect(resent.status).toBe(202);
      expect(resent.body.alreadyVerified).toBe(false);
      const second = await takeMail(u.email, { subject: 'Confirm your email address' });
      expect((await verify(first.token)).status).toBe(400); // replaced
      // signup issued 1, the resend 1: one more allowed, then the limit (3 per hour).
      expect((await harness.request('POST', '/auth/verify-email/resend', { token: u.token })).status).toBe(202);
      expect((await harness.request('POST', '/auth/verify-email/resend', { token: u.token })).status).toBe(429);
      expect((await verify(second.token)).status).toBe(400); // replaced by the third
      const third = await takeMail(u.email, { subject: 'Confirm your email address' });
      expect((await verify(third.token)).status).toBe(200);
      const after = await harness.request('POST', '/auth/verify-email/resend', { token: u.token });
      expect(after.body.alreadyVerified).toBe(true);
    });

    // Changing the address is its own flow now (emailChange.test.js covers it end to end): the new address counts as verified because the
    // link was opened from it.
    it('a new address is verified by the link that was sent to it', async () => {
      const u = await signup();
      const newEmail = `moved-${u.email}`;
      expect((await harness.request('POST', '/users/me/email', { token: u.token, body: { newEmail, currentPassword: PASSWORD } })).status).toBe(202);
      const mail = await takeMail(newEmail, { subject: 'Confirm your new email address' });
      expect(mail).not.toBeNull();
      expect(await mailCount(u.email)).toBe(1); // only the signup mail to the old address: nothing more
      expect((await harness.request('POST', '/auth/confirm-email-change', { body: { token: mail.token } })).status).toBe(200);
      const next = await login(newEmail, PASSWORD);
      expect(next.body.user.emailVerified).toBe(true);
    });

    it('a link for an address the person has since left verifies nothing', async () => {
      const u = await signup();
      const oldLink = await takeMail(u.email, { subject: 'Confirm your email address' });
      const elsewhere = `elsewhere-${u.email}`;
      await harness.request('POST', '/users/me/email', { token: u.token, body: { newEmail: elsewhere, currentPassword: PASSWORD } });
      const mail = await takeMail(elsewhere, { subject: 'Confirm your new email address' });
      await harness.request('POST', '/auth/confirm-email-change', { body: { token: mail.token } });
      expect((await verify(oldLink.token)).status).toBe(400);
    });
  });

  // ------------------------------------------------------------------------------------------------ re-authentication
  describe('export and deletion ask for the password again', () => {
    it('refuse without a session, with a wrong password and without the confirmation word, and change nothing', async () => {
      const u = await signup();
      expect((await harness.request('POST', '/users/me/export', { body: { password: PASSWORD } })).status).toBe(401);
      expect((await harness.request('DELETE', '/users/me', { body: { password: PASSWORD, confirm: 'DELETE' } })).status).toBe(401);
      const badExport = await harness.request('POST', '/users/me/export', { token: u.token, body: { password: 'wrong-password-here' } });
      expect([badExport.status, badExport.body.code]).toEqual([403, 'REAUTH_FAILED']);
      const badDelete = await harness.request('DELETE', '/users/me', { token: u.token, body: { password: 'wrong-password-here', confirm: 'DELETE' } });
      expect([badDelete.status, badDelete.body.code]).toEqual([403, 'REAUTH_FAILED']);
      expect((await harness.request('DELETE', '/users/me', { token: u.token, body: { password: PASSWORD } })).status).toBe(400);
      expect((await harness.request('DELETE', '/users/me', { token: u.token, body: { password: PASSWORD, confirm: 'delete' } })).status).toBe(400);
      expect(await db('User').countDocuments({ _id: u.oid })).toBe(1);
      expect((await me(u.token)).status).toBe(200); // the refusals did not end the session
    });
  });

  // ------------------------------------------------------------------------------------------------ seeding helpers
  async function seedCandidateData(u, tag) {
    const mark = `MARK-${tag}-${counter}`;
    const resume = await insertRaw(harness.mongoose, 'Resume', { orgId: u.orgId, userId: u.oid, title: `Resume ${mark}`, source: 'manual', status: 'parsed' });
    const version = await insertRaw(harness.mongoose, 'ResumeVersion', {
      orgId: u.orgId, resumeId: resume._id, rawText: `${u.name} ${mark} wrote code`, structuredData: { summary: mark, skills: ['node'], experience: [], education: [] },
    });
    await db('Resume').updateOne({ _id: resume._id }, { $set: { currentVersionId: version._id } });
    const embedding = await insertRaw(harness.mongoose, 'Embedding', {
      orgId: u.orgId, ownerType: 'resumeVersion', ownerId: version._id, chunkIndex: 0, chunkType: 'summary', text: `${mark} text`, contentHash: `h-${mark}`, model: 'stub', dimension: 2, vector: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]),
    });
    const aiJob = await insertRaw(harness.mongoose, 'AiJob', { orgId: u.orgId, type: 'resume-parse', status: 'done', createdBy: u.oid, payload: { resumeId: String(resume._id), userId: String(u.oid) }, result: { text: mark } });
    const embedJob = await insertRaw(harness.mongoose, 'AiJob', { orgId: u.orgId, type: 'embed-resume-version', status: 'queued', payload: { resumeVersionId: String(version._id) } });
    const file = await insertRaw(harness.mongoose, 'UploadedFile', { orgId: u.orgId, ownerUserId: u.oid, mimetype: 'application/pdf', size: 4, data: Buffer.from(mark), expiresAt: new Date(Date.now() + 3600_000) });
    await insertRaw(harness.mongoose, 'Notification', { orgId: u.orgId, userId: u.oid, type: 'resume-parsed', message: `done ${mark}` });
    await insertRaw(harness.mongoose, 'CoachingSession', { orgId: u.orgId, userId: u.oid, messages: [{ role: 'user', text: `${u.name} asks ${mark}` }] });
    await insertRaw(harness.mongoose, 'CoachingGoal', { orgId: u.orgId, userId: u.oid, targetRole: mark });
    // Work still waiting in Redis that names this person.
    await queues[QUEUE_NAMES.RESUME_PARSE].add('parse', { aiJobId: String(aiJob._id), orgId: String(u.orgId), resumeId: String(resume._id) }, { delay: 3_600_000 });
    await queues[QUEUE_NAMES.EMBED_RESUME_VERSION].add('embed', { aiJobId: String(embedJob._id), orgId: String(u.orgId), resumeVersionId: String(version._id) }, { delay: 3_600_000 });
    await queues[QUEUE_NAMES.EMAIL].add('send', { to: u.email, subject: 'pending', text: `pending ${mark}` }, { delay: 3_600_000 });
    return { mark, resume, version, embedding, aiJob, embedJob, file };
  }

  // A recruiter organization with one open job the candidate applied to.
  async function seedHiringOrg(recruiter, candidate, candidateData) {
    const job = await insertRaw(harness.mongoose, 'Job', { orgId: recruiter.orgId, createdBy: recruiter.oid, title: `Job-${counter}`, description: 'd', status: 'open', applicantCount: 2 });
    const application = await insertRaw(harness.mongoose, 'Application', {
      orgId: recruiter.orgId, jobId: job._id, candidateUserId: candidate.oid, candidateOrgId: candidate.orgId, resumeId: candidateData.resume._id, status: 'screening',
      statusHistory: [{ from: null, to: 'applied', by: candidate.oid, at: new Date() }, { from: 'applied', to: 'screening', by: recruiter.oid, at: new Date() }],
    });
    const match = await insertRaw(harness.mongoose, 'MatchResult', { orgId: recruiter.orgId, jobId: job._id, applicationId: application._id, candidateUserId: candidate.oid, score: 80 });
    return { job, application, match };
  }

  // Everything in the database, as one string per collection, to look for traces of a person.
  async function residue(needles) {
    const found = {};
    for (const collection of await harness.mongoose.connection.db.collections()) {
      const text = JSON.stringify(await collection.find({}).toArray());
      for (const needle of needles) if (text.includes(needle)) (found[collection.collectionName] ||= []).push(needle);
    }
    return found;
  }

  // ------------------------------------------------------------------------------------------------ export
  describe('account export', () => {
    it('returns the caller\'s own data as JSON and nothing of anyone else or any secret', async () => {
      const u = await signup('seeker', 'ex');
      const other = await signup('seeker', 'other');
      const recruiter = await signup('org_admin', 'rec');
      const mine = await seedCandidateData(u, 'ex');
      const theirs = await seedCandidateData(other, 'other');
      await seedHiringOrg(recruiter, u, mine);
      await login(u.email, PASSWORD);

      const res = await harness.request('POST', '/users/me/export', { token: u.token, body: { password: PASSWORD } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-disposition')).toMatch(/attachment/);
      const doc = res.body;
      expect(doc.format).toBe('ai-career-account-export/1');
      expect(doc.account).toMatchObject({ id: u.id, email: u.email, name: u.name });
      expect(doc.resumes).toHaveLength(1);
      expect(doc.resumes[0].versions[0].rawText).toContain(mine.mark);
      expect(doc.applications).toHaveLength(1);
      expect(doc.applications[0].history.map((h) => h.to)).toEqual(['applied', 'screening']);
      expect(doc.applications[0].history[0]).not.toHaveProperty('by'); // other people's ids are not exported
      expect(doc.coachingSessions[0].messages[0].text).toContain(mine.mark);
      expect(doc.devices.length).toBeGreaterThanOrEqual(2);
      expect(doc.embeddings.count).toBe(1);
      expect(doc.memberships[0].organization).toMatch(/^Org-ex/);

      const text = res.text;
      expect(text).not.toContain(theirs.mark);
      expect(text).not.toContain(other.email);
      expect(text).not.toContain(recruiter.email);
      expect(text).not.toContain(String(recruiter.oid));
      expect(text).not.toMatch(/passwordHash|tokenHash|\$2[aby]\$/);
      expect(text).not.toContain('vector');
      expect(await db('AuditLog').countDocuments({ actorUserId: u.oid, action: 'account.exported' })).toBe(1);
    });
  });

  // ------------------------------------------------------------------------------------------------ deletion
  describe('account deletion', () => {
    it('removes the person from every collection, the vectors, the files and the queue, and leaves other tenants alone', async () => {
      const u = await signup('seeker', 'del');
      const bystander = await signup('seeker', 'by');
      const recruiter = await signup('org_admin', 'rec');
      const mine = await seedCandidateData(u, 'del');
      const bystanderData = await seedCandidateData(bystander, 'by');
      const hiring = await seedHiringOrg(recruiter, u, mine);
      await insertRaw(harness.mongoose, 'Application', {
        orgId: recruiter.orgId, jobId: hiring.job._id, candidateUserId: bystander.oid, candidateOrgId: bystander.orgId, resumeId: bystanderData.resume._id, status: 'applied', statusHistory: [],
      });
      await login(u.email, PASSWORD);
      const before = await db('AuditLog').countDocuments({ actorUserId: u.oid });
      expect(before).toBeGreaterThan(0);
      const snapshot = async (orgId) => Object.fromEntries(await Promise.all(['Resume', 'ResumeVersion', 'Embedding', 'Notification', 'CoachingSession', 'Membership', 'Job', 'Application'].map(async (n) => [n, await db(n).countDocuments({ orgId })])));
      const bystanderBefore = await snapshot(bystander.orgId);
      const recruiterBefore = await snapshot(recruiter.orgId);

      const res = await harness.request('DELETE', '/users/me', { token: u.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ deleted: true, organizationsErased: 1 });
      expect(res.cookies.find((c) => c.startsWith('refreshToken='))).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i);

      // Nothing of theirs is left anywhere: not their id, address, name, or anything they wrote.
      expect(await residue([String(u.oid), u.email, u.name, mine.mark, String(mine.resume._id), String(mine.version._id)])).toEqual({});
      for (const [model, field] of [['User', '_id'], ['Resume', 'userId'], ['Session', 'userId'], ['Membership', 'userId'], ['Application', 'candidateUserId'], ['MatchResult', 'candidateUserId'], ['Notification', 'userId'], ['AiJob', 'createdBy'], ['UploadedFile', 'ownerUserId'], ['AccountToken', 'userId']]) {
        expect(await db(model).countDocuments({ [field]: u.oid }), `${model}.${field}`).toBe(0);
      }
      expect(await db('Embedding').countDocuments({ ownerId: mine.version._id })).toBe(0);
      expect(await db('AiJob').countDocuments({ _id: { $in: [mine.aiJob._id, mine.embedJob._id] } })).toBe(0);
      expect(await db('UploadedFile').countDocuments({ _id: mine.file._id })).toBe(0);
      expect(await db('Organization').countDocuments({ _id: u.orgId })).toBe(0);
      expect(await db('Resume').countDocuments({ orgId: u.orgId })).toBe(0);

      // The queue holds nothing that names them.
      for (const queue of [queues[QUEUE_NAMES.RESUME_PARSE], queues[QUEUE_NAMES.EMBED_RESUME_VERSION], queues[QUEUE_NAMES.EMAIL]]) {
        const jobs = await queue.getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 100);
        expect(jobs.filter((j) => JSON.stringify(j.data).includes(String(u.oid)) || JSON.stringify(j.data).includes(u.email) || JSON.stringify(j.data).includes(String(mine.aiJob._id)) || JSON.stringify(j.data).includes(String(mine.embedJob._id))), queue.name).toEqual([]);
      }
      // ...but the other person's queued work is still there.
      expect((await queues[QUEUE_NAMES.RESUME_PARSE].getJobs(['delayed'], 0, 100)).filter((j) => j.data.aiJobId === String(bystanderData.aiJob._id))).toHaveLength(1);

      // Other tenants are untouched: the bystander's data, and the hiring organization's, except the applicant's own rows.
      expect(await snapshot(bystander.orgId)).toEqual(bystanderBefore);
      const recruiterAfter = await snapshot(recruiter.orgId);
      expect(recruiterAfter).toEqual({ ...recruiterBefore, Application: recruiterBefore.Application - 1 });
      expect(await db('Job').findOne({ _id: hiring.job._id })).toMatchObject({ applicantCount: 1 }); // 2 -> 1
      expect(await db('MatchResult').countDocuments({ orgId: recruiter.orgId })).toBe(0);
      expect(await db('Application').countDocuments({ candidateUserId: bystander.oid })).toBe(1);
      expect(await db('Embedding').countDocuments({ ownerId: bystanderData.version._id })).toBe(1);

      // The audit trail stays, with a pseudonymous actor and no free text; the deletion itself is recorded.
      expect(await db('AuditLog').countDocuments({ actorUserId: u.oid })).toBe(0);
      const kept = await db('AuditLog').find({ action: 'auth.login' }).toArray();
      expect(kept.some((e) => e.metadata === null && String(e.actorUserId) !== String(u.oid))).toBe(true);
      const deletion = await db('AuditLog').findOne({ action: 'account.deleted' });
      expect(deletion).toBeTruthy();
      expect(JSON.stringify(deletion)).not.toContain(u.email);

      // They cannot get back in, and the address is free again.
      expect((await me(u.token)).status).toBe(401);
      expect((await login(u.email, PASSWORD)).status).toBe(401);
      expect((await harness.request('POST', '/auth/refresh', { headers: { cookie: u.cookie, 'x-requested-with': 't' } })).status).toBe(401);
      expect((await harness.request('POST', '/auth/signup', { body: { name: 'Again', email: u.email, password: PASSWORD, organizationName: 'New', role: 'seeker' } })).status).toBe(201);
    }, 60_000);

    it('refuses to delete the last administrator of an organization that has other members, and changes nothing', async () => {
      const admin = await signup('org_admin', 'adm');
      const member = await signup('seeker', 'mem');
      const data = await seedCandidateData(admin, 'adm');
      await db('Membership').insertOne({ orgId: admin.orgId, userId: member.oid, role: 'recruiter', status: 'active', invitedBy: null, createdAt: new Date(), updatedAt: new Date() });

      const res = await harness.request('DELETE', '/users/me', { token: admin.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LAST_ADMIN');
      expect(res.body.details.organizations).toEqual([expect.objectContaining({ orgId: String(admin.orgId), otherMembers: 1 })]);
      expect(await db('User').countDocuments({ _id: admin.oid })).toBe(1);
      expect(await db('Resume').countDocuments({ userId: admin.oid })).toBe(1);
      expect(await db('Embedding').countDocuments({ ownerId: data.version._id })).toBe(1);
      expect(await db('Membership').countDocuments({ orgId: admin.orgId })).toBe(2);
      expect((await me(admin.token)).status).toBe(200);
    });

    it('also refuses when the only other members are invited or suspended, not active', async () => {
      const admin = await signup('org_admin', 'adm');
      const invited = await signup('seeker', 'inv');
      await db('Membership').insertOne({ orgId: admin.orgId, userId: invited.oid, role: 'org_admin', status: 'invited', invitedBy: admin.oid, createdAt: new Date(), updatedAt: new Date() });
      const res = await harness.request('DELETE', '/users/me', { token: admin.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect([res.status, res.body.code]).toEqual([409, 'LAST_ADMIN']);
      expect(await db('User').countDocuments({ _id: admin.oid })).toBe(1);
    });

    it('lets an administrator go once another active administrator exists; the organization and the others stay', async () => {
      const admin = await signup('org_admin', 'adm');
      const second = await signup('seeker', 'second');
      const job = await insertRaw(harness.mongoose, 'Job', { orgId: admin.orgId, createdBy: admin.oid, title: 'Kept job', description: 'd', status: 'open' });
      const invite = await insertRaw(harness.mongoose, 'Membership', { orgId: admin.orgId, userId: second.oid, role: 'org_admin', status: 'active', invitedBy: admin.oid });
      const audit = await db('AuditLog').insertOne({ orgId: admin.orgId, actorUserId: admin.oid, action: 'member.invited', targetType: 'Membership', targetId: invite._id, metadata: { email: second.email, role: 'org_admin' }, createdAt: new Date(), updatedAt: new Date() });
      const aboutAdmin = await db('AuditLog').insertOne({ orgId: admin.orgId, actorUserId: second.oid, action: 'member.invited', targetType: 'Membership', targetId: invite._id, metadata: { email: admin.email.toUpperCase(), role: 'recruiter' }, createdAt: new Date(), updatedAt: new Date() });

      const res = await harness.request('DELETE', '/users/me', { token: admin.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(res.status).toBe(200);
      expect(res.body.organizationsErased).toBe(0);
      expect(await db('Organization').countDocuments({ _id: admin.orgId })).toBe(1);
      expect(await db('Membership').find({ orgId: admin.orgId }).toArray()).toHaveLength(1);
      expect(await db('Membership').countDocuments({ orgId: admin.orgId, userId: admin.oid })).toBe(0);
      // What the administrator authored stays, but no longer names them.
      const keptJob = await db('Job').findOne({ _id: job._id });
      expect(keptJob.title).toBe('Kept job');
      expect(String(keptJob.createdBy)).not.toBe(String(admin.oid));
      expect(String((await db('Membership').findOne({ _id: invite._id })).invitedBy)).not.toBe(String(admin.oid));
      const pseudonymised = await db('AuditLog').findOne({ _id: audit.insertedId });
      expect(String(pseudonymised.actorUserId)).not.toBe(String(admin.oid));
      expect(pseudonymised.metadata).toBeNull();
      // An entry another person made ABOUT the deleted admin loses their address.
      expect(JSON.stringify(await db('AuditLog').findOne({ _id: aboutAdmin.insertedId }))).not.toContain(admin.email);
      expect(await residue([String(admin.oid), admin.email, admin.name])).toEqual({});
      // The remaining administrator is untouched and can still sign in.
      expect((await login(second.email, PASSWORD)).status).toBe(200);
    });

    it("a member who is not an administrator can leave; the organization's records stay and lose only their name", async () => {
      const admin = await signup('org_admin', 'adm');
      const recruiter = await signup('seeker', 'rec');
      await insertRaw(harness.mongoose, 'Membership', { orgId: admin.orgId, userId: recruiter.oid, role: 'recruiter', status: 'active', invitedBy: admin.oid });
      const set = await insertRaw(harness.mongoose, 'InterviewSet', { orgId: admin.orgId, createdBy: recruiter.oid, targetRole: 'Engineer', questions: [] });
      const candidate = await signup('seeker', 'cand');
      const candData = await seedCandidateData(candidate, 'cand');
      const hiring = await seedHiringOrg(admin, candidate, candData);
      await db('Application').updateOne({ _id: hiring.application._id }, { $set: { 'statusHistory.1.by': recruiter.oid } });

      const res = await harness.request('DELETE', '/users/me', { token: recruiter.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(res.status).toBe(200);
      expect(res.body.organizationsErased).toBe(1); // their own personal organization only
      expect(await db('Organization').countDocuments({ _id: admin.orgId })).toBe(1);
      expect(String((await db('InterviewSet').findOne({ _id: set._id })).createdBy)).not.toBe(String(recruiter.oid));
      const app = await db('Application').findOne({ _id: hiring.application._id });
      expect(app.status).toBe('screening');
      expect(app.statusHistory.map((h) => String(h.by))).not.toContain(String(recruiter.oid));
      expect(await residue([String(recruiter.oid), recruiter.email, recruiter.name])).toEqual({});
      // The candidate's own data is intact.
      expect(await db('Resume').countDocuments({ userId: candidate.oid })).toBe(1);
    });

    it('the only member of a hiring organization takes its jobs and applications with them; the applicants keep their own data', async () => {
      const admin = await signup('org_admin', 'solo');
      const candidate = await signup('seeker', 'cand');
      const candData = await seedCandidateData(candidate, 'cand');
      const hiring = await seedHiringOrg(admin, candidate, candData);
      await login(admin.email, PASSWORD);

      const res = await harness.request('DELETE', '/users/me', { token: admin.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(res.status).toBe(200);
      expect(await db('Job').countDocuments({ _id: hiring.job._id })).toBe(0);
      expect(await db('Application').countDocuments({ _id: hiring.application._id })).toBe(0);
      expect(await db('MatchResult').countDocuments({ orgId: admin.orgId })).toBe(0);
      expect(await db('Organization').countDocuments({ _id: admin.orgId })).toBe(0);
      // The candidate, and what they own, are untouched.
      expect(await db('User').countDocuments({ _id: candidate.oid })).toBe(1);
      expect(await db('Resume').countDocuments({ userId: candidate.oid })).toBe(1);
      expect(await db('Embedding').countDocuments({ ownerId: candData.version._id })).toBe(1);
      expect((await login(candidate.email, PASSWORD)).status).toBe(200);
      expect(await residue([String(admin.oid), admin.email, admin.name])).toEqual({});
    });

    it('a second deletion request does nothing and an old token is useless', async () => {
      const u = await signup();
      const first = await harness.request('DELETE', '/users/me', { token: u.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(first.status).toBe(200);
      const second = await harness.request('DELETE', '/users/me', { token: u.token, body: { password: PASSWORD, confirm: 'DELETE' } });
      expect(second.status).toBe(401);
    });
  });
});
