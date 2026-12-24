import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');

// A link in an email is a credential. Once the owner has changed the password or the address, no link sent before may still work:
// otherwise a link that was in a mailbox the owner no longer trusts locks them out or takes the account back.
const PASSWORD = 'a-long-enough-password';
const NEW_PASSWORD = 'another-long-enough-password';

describe('account links die when the password or the address changes', () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let processEmail;
  let devOutbox;
  let counter = 0;

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require('../../src/queue/queues'));
    processEmail = require('../../src/queue/processors/email.processor');
    ({ devOutbox } = require('../../src/lib/mailer'));
  });
  afterAll(async () => harness.stop());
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
  const post = (path, body, token) => harness.request('POST', path, { body, token });

  // A person with one unused link of each kind: verify, reset, change address.
  async function personWithAllLinks() {
    counter += 1;
    const email = `links${counter}@account-links.test`;
    const newEmail = `links${counter}-new@account-links.test`;
    const res = await post('/auth/signup', { name: `P ${counter}`, email, password: PASSWORD, organizationName: `Org ${counter}`, role: 'seeker' });
    expect(res.status).toBe(201);
    const verify = await takeToken(email);
    await post('/auth/forgot-password', { email });
    const reset = await takeToken(email);
    const asked = await post('/users/me/email', { newEmail, currentPassword: PASSWORD }, res.body.accessToken);
    expect(asked.status).toBe(202);
    const change = await takeToken(newEmail);
    return { email, newEmail, id: res.body.user.id, token: res.body.accessToken, links: { verify, reset, change } };
  }

  const useLink = (kind, token) => {
    if (kind === 'verify') return post('/auth/verify-email', { token });
    if (kind === 'reset') return post('/auth/reset-password', { token, password: 'attacker-chosen-password' });
    return post('/auth/confirm-email-change', { token });
  };
  // The three events that must end every other link.
  const events = {
    reset: (p) => useLink('reset', p.links.reset).then(() => null),
    password: (p) => post('/users/me/password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, p.token),
    email: (p) => useLink('change', p.links.change),
  };
  const ownLink = { reset: 'reset', password: null, email: 'change' };

  for (const [event, run] of Object.entries(events)) {
    for (const kind of ['verify', 'reset', 'change']) {
      if (ownLink[event] === kind) continue;
      it(`after "${event}", the unused ${kind} link sent earlier is refused`, async () => {
        const p = await personWithAllLinks();
        if (event === 'reset') {
          const done = await post('/auth/reset-password', { token: p.links.reset, password: NEW_PASSWORD });
          expect(done.status).toBeLessThan(300);
        } else {
          const done = await run(p);
          expect(done.status).toBeLessThan(300);
        }
        const late = await useLink(kind, p.links[kind]);
        expect(late.status, `${kind} link after ${event}`).toBe(400);
      });
    }
  }

  it('a reset link cannot be used after the password was changed, and so cannot lock the owner out', async () => {
    const p = await personWithAllLinks();
    expect((await events.password(p)).status).toBe(204);
    expect((await useLink('reset', p.links.reset)).status).toBe(400);
    const login = await post('/auth/login', { email: p.email, password: NEW_PASSWORD });
    expect(login.status).toBe(200);
  });

  it('two of the events at the same moment leave no usable link and no live session', async () => {
    const p = await personWithAllLinks();
    const [a, b] = await Promise.all([post('/auth/reset-password', { token: p.links.reset, password: NEW_PASSWORD }), events.email(p)]);
    expect([a.status, b.status].some((s) => s === 200)).toBe(true);
    for (const kind of ['verify', 'reset', 'change']) {
      const late = await useLink(kind, p.links[kind]);
      expect(late.status, `${kind} link after the race`).toBe(400);
    }
    const sessions = await harness.mongoose.model('Session').countDocuments({ userId: p.id, revokedAt: null });
    expect(sessions).toBe(0);
  });
});
