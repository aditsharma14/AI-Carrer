import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');

// A password is checked, and something is granted later. If the password (or the address) changed in between, the grant must be refused.
// Five things are granted after a password check: a signed-in session, an email-change link, a password change, an account export and
// the deletion of the account. Each is held at the point just before its transaction (a hook on transaction.run, no sleeps), a
// password reset or an email change is run to completion, and then the grant is let go: it must be refused and leave nothing behind.
const PASSWORD = 'a-long-enough-password';
const RESET_PASSWORD = 'chosen-in-the-reset-form';

describe('a grant made after a password check is refused if the password or the address changed meanwhile', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let transaction;
  let realRun;
  let counter = 0;

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    processEmail = require('../../src/queue/processors/email.processor');
    ({ devOutbox } = require('../../src/lib/mailer'));
    transaction = require('../../src/lib/transaction');
    realRun = transaction.run;
  });
  afterAll(async () => harness.stop());
  afterEach(() => vi.restoreAllMocks());
  beforeEach(async () => {
    await harness.reset();
    for (const queue of Object.values(queues)) await queue.obliterate({ force: true });
  });

  async function takeToken(to) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mine = jobs.filter((j) => j.data.to === to).sort((a, b) => b.timestamp - a.timestamp);
    expect(mine.length, `a mail to ${to}`).toBeGreaterThan(0);
    devOutbox.clear();
    await processEmail(mine[0]);
    await mine[0].remove();
    const sent = devOutbox.messages().find((m) => m.to === to);
    return decodeURIComponent(/#token=([^\s"]+)/.exec(sent.text)[1]);
  }
  const call = (method, path, body, token) => harness.request(method, path, { body, token });

  async function person() {
    counter += 1;
    const email = `cv${counter}@credential-version.test`;
    const res = await call('POST', '/auth/signup', { name: `P ${counter}`, email, password: PASSWORD, organizationName: `Org ${counter}`, role: 'seeker' });
    expect(res.status).toBe(201);
    await takeToken(email); // the verification mail
    await call('POST', '/auth/forgot-password', { email });
    const resetLink = await takeToken(email);
    const newEmail = `cv${counter}-new@credential-version.test`;
    const asked = await call('POST', '/users/me/email', { newEmail, currentPassword: PASSWORD }, res.body.accessToken);
    expect(asked.status).toBe(202);
    const changeLink = await takeToken(newEmail);
    return { email, newEmail, id: res.body.user.id, token: res.body.accessToken, resetLink, changeLink };
  }

  // Holds the next transaction of the grant just before it starts; `release` lets it go and returns its response.
  async function hold(start) {
    let armed = true;
    let reached;
    const arrived = new Promise((resolve) => { reached = resolve; });
    let letGo;
    const gate = new Promise((resolve) => { letGo = resolve; });
    const spy = vi.spyOn(transaction, 'run').mockImplementation(async (fn) => {
      if (armed) {
        armed = false;
        reached();
        await gate;
      }
      return realRun(fn);
    });
    const pending = start();
    // A grant that never opens a transaction has nothing to hold: it simply finishes, and its answer is judged below.
    await Promise.race([arrived, pending]);
    armed = false;
    return { release: async () => { letGo(); const res = await pending; spy.mockRestore(); return res; } };
  }

  const changes = {
    reset: async (p) => expect((await call('POST', '/auth/reset-password', { token: p.resetLink, password: RESET_PASSWORD })).status).toBeLessThan(300),
    email: async (p) => expect((await call('POST', '/auth/confirm-email-change', { token: p.changeLink })).status).toBeLessThan(300),
  };

  const User = () => harness.mongoose.model('User');
  const liveSessions = (p) => harness.mongoose.model('Session').countDocuments({ userId: p.id, revokedAt: null });
  const unusedLinks = (p) => harness.mongoose.model('AccountToken').countDocuments({ userId: p.id, usedAt: null });

  const grants = {
    'a signed-in session': {
      start: (p) => () => call('POST', '/auth/login', { email: p.email, password: PASSWORD }),
      refused: (res) => expect(res.status).toBe(401),
      nothingLeft: async (p) => expect(await liveSessions(p)).toBe(0),
    },
    'an email-change link': {
      start: (p) => () => call('POST', '/users/me/email', { newEmail: `other-${p.newEmail}`, currentPassword: PASSWORD }, p.token),
      refused: (res) => expect(res.status).toBe(400),
      nothingLeft: async (p) => expect(await unusedLinks(p)).toBe(0),
    },
    'a password change': {
      start: (p) => () => call('POST', '/users/me/password', { currentPassword: PASSWORD, newPassword: 'attacker-chosen-password' }, p.token),
      refused: (res) => expect(res.status).toBe(400),
      nothingLeft: async (p) => {
        const hash = (await User().findById(p.id)).passwordHash;
        expect(await require('../../src/modules/identity/passwordHash').compare('attacker-chosen-password', hash)).toBe(false);
      },
    },
    'an account export': {
      start: (p) => () => call('POST', '/users/me/export', { password: PASSWORD }, p.token),
      refused: (res) => {
        expect(res.status).toBe(403);
        expect(res.body.email).toBeUndefined();
      },
      nothingLeft: async () => {},
    },
    'the deletion of the account': {
      start: (p) => () => call('DELETE', '/users/me', { password: PASSWORD, confirm: 'DELETE' }, p.token),
      refused: (res) => expect(res.status).toBe(403),
      nothingLeft: async (p) => expect(await User().countDocuments({ _id: p.id })).toBe(1),
    },
  };

  for (const [grantName, grant] of Object.entries(grants)) {
    for (const [changeName, change] of Object.entries(changes)) {
      it(`${grantName} held after its password check is refused when a ${changeName === 'reset' ? 'password reset' : 'email change'} lands first`, async () => {
        const p = await person();
        const held = await hold(grant.start(p));
        await change(p);
        const res = await held.release();
        grant.refused(res);
        await grant.nothingLeft(p);
      });
    }
  }

  it('a person whose record has no credentialVersion at all still signs in, changes password and resets', async () => {
    const p = await person();
    await User().collection.updateOne({ _id: new harness.mongoose.Types.ObjectId(p.id) }, { $unset: { credentialVersion: '' } });
    expect((await call('POST', '/auth/login', { email: p.email, password: PASSWORD })).status).toBe(200);
    expect((await call('POST', '/users/me/password', { currentPassword: PASSWORD, newPassword: RESET_PASSWORD }, p.token)).status).toBeLessThan(300);
    const again = await call('POST', '/auth/login', { email: p.email, password: RESET_PASSWORD });
    expect(again.status).toBe(200);
  });

  it('a link issued before the password changed is refused even if it was somehow still unused', async () => {
    const p = await person();
    await User().collection.updateOne({ _id: new harness.mongoose.Types.ObjectId(p.id) }, { $inc: { credentialVersion: 1 } });
    expect((await call('POST', '/auth/confirm-email-change', { token: p.changeLink })).status).toBe(400);
    expect((await call('POST', '/auth/reset-password', { token: p.resetLink, password: RESET_PASSWORD })).status).toBe(400);
  });
});
