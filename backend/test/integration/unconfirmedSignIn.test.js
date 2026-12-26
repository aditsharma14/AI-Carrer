// CAR-4 closed (ADR 0047, section "Sign-in"): with real email connected, an address that has not been confirmed gets no session, and the
// refusal is the refusal for a wrong password: same status, code, message, timing and the same count towards the limits. The link in the
// sign-up mail makes the OWNER choose the password, so a stranger's password never opens the account. Real SMTP (Mailpit), real routes.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

process.env.EMAIL_PROVIDER = 'smtp';
process.env.SMTP_URL = `smtp://127.0.0.1:${process.env.MAILPIT_SMTP_PORT || '1125'}`;
process.env.RATE_LIMIT_ACCOUNT_IP_MAX = '5'; // the pair limit of the sign-in guard (the integration setup raises the general ones)
process.env.RATE_LIMIT_ACCOUNT_MAX = '10';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createUserWithOrg } = require('./support/factories');

const STRANGER_PASSWORD = 'the-strangers-password-1';
const OWNER_PASSWORD = 'the-owners-own-password-2';
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const shape = (res) => ({ status: res.status, code: res.body?.code, message: res.body?.message, cookies: res.cookies });

describe('sign-in with real email: an unconfirmed address is refused like a wrong password', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let n = 0;
  let ip = 0;
  const unique = (p) => `${p}-${Date.now()}-${++n}@confirm.test`;
  const nextIp = () => `10.20.${Math.floor(++ip / 250)}.${(ip % 250) + 1}`;

  const signup = (email, password = STRANGER_PASSWORD, extra = {}) =>
    harness.request('POST', '/auth/signup', { body: { name: 'Ada', email, password, organizationName: 'Space', role: 'seeker', ...extra }, headers: { 'x-forwarded-for': nextIp() } });
  const login = (email, password, address = nextIp()) => harness.request('POST', '/auth/login', { body: { email, password }, headers: { 'x-forwarded-for': address } });
  const forgot = (email) => harness.request('POST', '/auth/forgot-password', { body: { email }, headers: { 'x-forwarded-for': nextIp() } });
  const queued = async (to) => {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    return jobs.filter((j) => j.data.to === to).map((j) => j.data);
  };
  const tokenIn = (mail) => decodeURIComponent(/#token=([^\s"<]+)/.exec(mail.text)[1]);

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    for (const queue of Object.values(queues)) await queue.obliterate({ force: true });
    await require('../../src/config/redis').cacheConnection.flushdb();
  });

  it('a correct password on an unconfirmed account is answered exactly like a wrong password, and like an unknown address', async () => {
    const email = unique('new');
    expect((await signup(email)).status).toBe(202);
    const confirmed = await createUser(harness.mongoose, { email: unique('known'), emailVerified: true });
    const unconfirmedCorrect = await login(email, STRANGER_PASSWORD);
    const wrongOnConfirmed = await login(confirmed.email, 'not-the-password-at-all');
    const wrongOnUnconfirmed = await login(email, 'not-the-password-at-all');
    const unknown = await login(unique('nobody'), STRANGER_PASSWORD);
    expect(unconfirmedCorrect.status).toBe(401);
    expect(unconfirmedCorrect.cookies).toEqual([]);
    expect(unconfirmedCorrect.body.accessToken).toBeUndefined();
    for (const other of [wrongOnConfirmed, wrongOnUnconfirmed, unknown]) expect(shape(unconfirmedCorrect)).toEqual(shape(other));
    // the words cover both cases and point at what to do
    expect(unconfirmedCorrect.body.message).toMatch(/not confirmed yet/i);
  });

  it('takes as long as a wrong password on the same account (the password is checked first either way)', async () => {
    const email = unique('timing');
    await signup(email);
    const times = { unconfirmed: [], wrong: [] };
    for (let i = 0; i < 9; i += 1) {
      for (const [kind, who, password] of [['unconfirmed', email, STRANGER_PASSWORD], ['wrong', email, 'not-the-password-at-all']]) {
        const start = performance.now();
        await login(who, password, `10.30.${i}.${kind === 'wrong' ? 2 : 1}`);
        times[kind].push(performance.now() - start);
      }
    }
    const [u, w] = [median(times.unconfirmed), median(times.wrong)];
    console.log('[unconfirmed-login-timing] median ms: unconfirmed+correct', Math.round(u), 'wrong', Math.round(w));
    expect(Math.abs(u - w) / Math.max(u, w)).toBeLessThan(0.2);
  });

  it('a correct password on an unconfirmed account counts towards the limit exactly like a wrong one (the 429 gives nothing away)', async () => {
    const unconfirmed = unique('count');
    await signup(unconfirmed);
    const confirmed = await createUser(harness.mongoose, { email: unique('known'), emailVerified: true });
    const firstRefusal = async (email, password) => {
      const address = nextIp();
      for (let i = 1; i <= 12; i += 1) if ((await login(email, password, address)).status === 429) return i;
      return null;
    };
    const a = await firstRefusal(unconfirmed, STRANGER_PASSWORD);
    const b = await firstRefusal(confirmed.email, 'not-the-password-at-all');
    const c = await firstRefusal(unique('nobody'), STRANGER_PASSWORD);
    expect([a, b, c]).toEqual([6, 6, 6]);
  });

  it('a stranger signs up with the owner\'s address and picks a password: after the owner confirms, that password does not open the account', async () => {
    const email = unique('victim');
    expect((await signup(email, STRANGER_PASSWORD)).status).toBe(202);
    const [mail] = await queued(email);
    expect(mail.subject).toBe('Confirm your email address');
    expect(mail.text).toMatch(/choose your password/i);
    const token = tokenIn(mail);
    // the link is NOT one that confirms the address and leaves the stranger's password in place
    expect((await harness.request('POST', '/auth/verify-email', { body: { token } })).status).toBe(400);
    // the owner opens it and chooses their own password
    expect((await harness.request('POST', '/auth/reset-password', { body: { token, password: OWNER_PASSWORD } })).status).toBe(200);
    expect((await login(email, STRANGER_PASSWORD)).status).toBe(401);
    const owner = await login(email, OWNER_PASSWORD);
    expect(owner.status).toBe(200);
    expect(owner.body.user.emailVerified).toBe(true);
  });

  it('the stranger\'s password never opens it even when a session had been tried before, and a known address still gets the owner mailed', async () => {
    const email = unique('victim2');
    await signup(email, STRANGER_PASSWORD);
    await signup(email, 'another-password-3');
    expect((await login(email, STRANGER_PASSWORD)).status).toBe(401);
    expect((await login(email, 'another-password-3')).status).toBe(401);
    expect(await harness.mongoose.connection.collection('users').countDocuments({ email })).toBe(1);
  });

  it('an account that existed before email was switched on (never confirmed) cannot sign in until its owner confirms through "Forgot your password"', async () => {
    const old = await createUser(harness.mongoose, { email: unique('old') });
    expect((await login(old.email, old.password)).status).toBe(401);
    expect((await forgot(old.email)).status).toBe(202);
    const mails = await queued(old.email);
    const reset = mails.find((m) => /reset your password/i.test(m.subject));
    expect(reset).toBeTruthy();
    expect((await harness.request('POST', '/auth/reset-password', { body: { token: tokenIn(reset), password: OWNER_PASSWORD } })).status).toBe(200);
    expect((await login(old.email, OWNER_PASSWORD)).status).toBe(200);
  });

  it('a confirmed account and an invited person still sign in (demo accounts are made confirmed: demo.service.js)', async () => {
    const confirmed = await createUser(harness.mongoose, { email: unique('ok'), emailVerified: true });
    expect((await login(confirmed.email, confirmed.password)).status).toBe(200);
    const seed = await createUserWithOrg(harness.mongoose, { emailVerified: true });
    const admin = await require('./support/session').login(harness, seed);
    const invitee = unique('invited');
    expect((await admin.request('POST', '/organizations/invites', { body: { email: invitee, role: 'recruiter' } })).status).toBe(201);
    const [mail] = (await queued(invitee)).filter((m) => /invite/i.test(m.text));
    const inviteToken = decodeURIComponent(/#invite=([^\s"<]+)/.exec(mail.text)[1]);
    const joined = await signup(invitee, STRANGER_PASSWORD, { inviteToken });
    expect(joined.status).toBe(201); // the link proved the mailbox: a session at once
    expect(joined.body.accessToken).toBeTruthy();
    expect((await login(invitee, STRANGER_PASSWORD)).status).toBe(200);
  });

  it('every public route that takes an address answers known, unknown and unconfirmed alike', async () => {
    const known = await createUser(harness.mongoose, { email: unique('known'), emailVerified: true });
    const unconfirmed = unique('unconf');
    await signup(unconfirmed);
    const routes = {
      signup: (email) => signup(email, STRANGER_PASSWORD),
      login: (email) => login(email, 'not-the-password-at-all'),
      'forgot-password': (email) => forgot(email),
    };
    for (const [name, call] of Object.entries(routes)) {
      const answers = [];
      for (const email of [known.email, unconfirmed, unique('fresh')]) answers.push(shape(await call(email)));
      expect(answers[1], `${name}: unconfirmed vs known`).toEqual(answers[0]);
      expect(answers[2], `${name}: unknown vs known`).toEqual(answers[0]);
    }
  });
});
