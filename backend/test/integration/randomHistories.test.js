import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

process.env.ACCOUNT_TOKEN_MAX_PER_HOUR = '100000'; // the hourly limit on links is not what is under test
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');

// RANDOM HISTORIES against an independent model (master plan item 12). A history is a seeded random list of what people do with an account:
// sign in, ask for a reset link, use it, change the password, ask for an address change, open its link. A plain model written here, with no
// code from the app, says which sign-ins and which links must be alive after every step. After every step the real server is asked about
// every token ever issued (alive in the model: accepted; dead in the model: refused), and nothing is skipped.
//
// With some probability a step is an OVERLAP: a grant (sign-in, a change-address link, a password change) is held just before its transaction
// by a hook, a change (reset, address change, password change) runs to completion, and then the grant is let go. Whatever the order, once a
// change has succeeded no session and no unused link that existed before it may be alive.
//
//   RANDOM_HISTORY_SEED   one seed to replay (printed with every failure)
//   RANDOM_HISTORY_STEPS  the total number of steps; the default is short enough for CI
const STEPS = Number(process.env.RANDOM_HISTORY_STEPS) || 60;
const SEEDS = process.env.RANDOM_HISTORY_SEED ? [Number(process.env.RANDOM_HISTORY_SEED)] : [1, 2, 3];
const PER_HISTORY = 12;
const PASSWORD = 'a-long-enough-password';
const RUN = Date.now().toString(36);

function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('random histories of an account against a model', () => {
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

  const call = (method, path, body, token) => harness.request(method, path, { body, token });

  async function takeToken(to) {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(['waiting', 'delayed', 'prioritized', 'paused', 'active'], 0, 500);
    const mine = jobs.filter((j) => j.data.to === to).sort((a, b) => b.timestamp - a.timestamp);
    if (!mine.length) return null;
    devOutbox.clear();
    await processEmail(mine[0]);
    await mine[0].remove();
    const sent = devOutbox.messages().find((m) => m.to === to);
    return sent ? decodeURIComponent(/#token=([^\s"]+)/.exec(sent.text)[1]) : null;
  }

  // Holds the grant just before its transaction (see credentialVersion.test.js); `release` lets it go.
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
    await Promise.race([arrived, pending]);
    armed = false;
    return { release: async () => { letGo(); const res = await pending; spy.mockRestore(); return res; } };
  }

  async function newAccount(label) {
    counter += 1;
    const email = `rh${RUN}-${counter}-${label}@random-history.test`;
    const res = await call('POST', '/auth/signup', { name: `R ${counter}`, email, password: PASSWORD, organizationName: `Org ${label} ${counter}`, role: 'seeker' });
    if (res.status !== 201) throw new Error(`signup failed ${res.status}`);
    await takeToken(email); // the verification mail
    return { id: res.body.user.id, email, password: PASSWORD, used: [PASSWORD], tokens: [{ token: res.body.accessToken, alive: true }], resets: [], changes: [] };
  }

  const kill = (m) => { m.tokens.forEach((t) => { t.alive = false; }); m.resets.forEach((l) => { l.alive = false; }); m.changes.forEach((l) => { l.alive = false; }); };
  const liveToken = (m) => m.tokens.find((t) => t.alive);
  const liveLink = (list) => list.find((l) => l.alive);
  let sequence = 0; // every generated address and password is new: a long history asks for an address change many times
  const stamp = (n) => `${n}-${RUN}-${counter}-${(sequence += 1)}`;

  async function verify(m, where) {
    for (const t of m.tokens) {
      const res = await harness.request('GET', '/auth/me', { token: t.token });
      expect(res.status === 200, `${where}: a token the model says is ${t.alive ? 'alive' : 'dead'} was answered ${res.status}`).toBe(t.alive);
    }
  }

  // ---- sequential steps: the model says what must happen ----
  const steps = {
    async login(m, rnd) {
      const wrong = rnd() < 0.2;
      const res = await call('POST', '/auth/login', { email: m.email, password: wrong ? 'not-the-password-at-all' : m.password });
      expect(res.status, 'login').toBe(wrong ? 401 : 200);
      if (!wrong) m.tokens.push({ token: res.body.accessToken, alive: true });
    },
    async forgot(m) {
      await call('POST', '/auth/forgot-password', { email: m.email });
      const token = await takeToken(m.email);
      expect(token, 'a reset mail').not.toBeNull();
      m.resets.forEach((l) => { l.alive = false; }); // a newer link replaces the older ones
      m.resets.push({ token, alive: true });
    },
    async reset(m, rnd) {
      if (!m.resets.length) return;
      const link = m.resets[rnd() < 0.7 ? m.resets.length - 1 : Math.floor(rnd() * m.resets.length)];
      const next = stamp('reset-pw-long-enough');
      const res = await call('POST', '/auth/reset-password', { token: link.token, password: next });
      if (link.alive) {
        expect(res.status, 'reset with a live link').toBeLessThan(300);
        m.password = next;
        kill(m);
      } else expect(res.status, 'reset with a dead link').toBe(400);
    },
    async changePassword(m) {
      const t = m.tokens[m.tokens.length - 1];
      const next = stamp('changed-pw-long-enough');
      const res = await call('POST', '/users/me/password', { currentPassword: m.password, newPassword: next }, t.token);
      if (t.alive) {
        expect(res.status, 'password change with a live session').toBeLessThan(300);
        m.password = next;
        kill(m);
      } else expect(res.status, 'password change with a dead session').toBe(401);
    },
    async askAddress(m) {
      const t = liveToken(m);
      if (!t) return;
      const newEmail = `rh-new-${stamp('a')}@random-history.test`;
      const res = await call('POST', '/users/me/email', { newEmail, currentPassword: m.password }, t.token);
      expect(res.status, 'asking for an address change').toBe(202);
      const token = await takeToken(newEmail);
      expect(token, 'a change-address mail').not.toBeNull();
      m.changes.forEach((l) => { l.alive = false; });
      m.changes.push({ token, alive: true, newEmail });
    },
    async openAddress(m, rnd) {
      if (!m.changes.length) return;
      const link = m.changes[rnd() < 0.7 ? m.changes.length - 1 : Math.floor(rnd() * m.changes.length)];
      const res = await call('POST', '/auth/confirm-email-change', { token: link.token });
      if (link.alive) {
        expect(res.status, 'opening a live change-address link').toBeLessThan(300);
        m.email = link.newEmail;
        kill(m);
      } else expect(res.status, 'opening a dead change-address link').toBe(400);
    },
  };

  // ---- overlaps: a grant held, a change completed, the grant let go ----
  const grants = {
    async login(m) { return () => call('POST', '/auth/login', { email: m.email, password: m.password }); },
    async address(m) {
      const t = liveToken(m);
      return t ? () => call('POST', '/users/me/email', { newEmail: `rh-late-${stamp('l')}@random-history.test`, currentPassword: m.password }, t.token) : null;
    },
    async password(m) {
      const t = liveToken(m);
      return t ? () => call('POST', '/users/me/password', { currentPassword: m.password, newPassword: stamp('late-pw-long-enough') }, t.token) : null;
    },
  };
  const changes = {
    async reset(m) {
      const link = liveLink(m.resets);
      const password = stamp('winner-pw-long-enough');
      return link ? { run: () => call('POST', '/auth/reset-password', { token: link.token, password }), won: () => { m.password = password; m.used.push(password); } } : null;
    },
    async address(m) {
      const link = liveLink(m.changes);
      return link ? { run: () => call('POST', '/auth/confirm-email-change', { token: link.token }), won: () => { m.email = link.newEmail; } } : null;
    },
  };

  async function overlap(m, rnd, where) {
    const grantName = Object.keys(grants)[Math.floor(rnd() * 3)];
    const changeName = Object.keys(changes)[Math.floor(rnd() * 2)];
    const start = await grants[grantName](m);
    const change = await changes[changeName](m);
    if (!start || !change) return false;
    const held = await hold(start);
    const done = await change.run();
    const late = await held.release();
    expect(done.status, `${where}: the change (${changeName}) runs alone`).toBeLessThan(300);
    change.won();
    kill(m);
    // The grant was held before its transaction, so it came after the change: it must be refused, and leave nothing alive behind it.
    expect(late.status, `${where}: ${grantName} granted after a ${changeName} that changed the credentials`).toBeGreaterThanOrEqual(400);
    const sessions = await harness.mongoose.model('Session').countDocuments({ userId: m.id, revokedAt: null });
    const links = await harness.mongoose.model('AccountToken').countDocuments({ userId: m.id, usedAt: null });
    expect(sessions, `${where}: sessions alive after ${grantName} was held across a ${changeName}`).toBe(0);
    expect(links, `${where}: unused links after ${grantName} was held across a ${changeName}`).toBe(0);
    m.resets.forEach((l) => { l.alive = false; });
    m.changes.forEach((l) => { l.alive = false; });
    return true;
  }

  for (const seed of SEEDS) {
    it(`seed ${seed}: ${STEPS} steps in histories of ${PER_HISTORY}`, async () => {
      const rnd = prng(seed);
      const names = Object.keys(steps);
      let done = 0;
      let overlaps = 0;
      console.log(`random histories: seed ${seed}, ${STEPS} steps`);
      while (done < STEPS) {
        const m = await newAccount(`s${seed}h${done}`);
            for (let i = 0; i < PER_HISTORY && done < STEPS; i += 1, done += 1) {
          const where = `seed ${seed}, step ${done}`;
          if (rnd() < 0.25 && (await overlap(m, rnd, where))) {
            overlaps += 1;
            await verify(m, `${where} (overlap)`);
            continue;
          }
          const name = names[Math.floor(rnd() * names.length)];
          const before = m.password;
          await steps[name](m, rnd);
          if (m.password !== before) m.used.push(m.password);
          await verify(m, `${where} (${name})`);
        }
      }
      console.log(`random histories: seed ${seed} finished, ${overlaps} overlaps`);
      if (process.env.RANDOM_HISTORY_REPORT) fs.appendFileSync(process.env.RANDOM_HISTORY_REPORT, `account histories: seed ${seed}, ${STEPS} steps, ${overlaps} overlaps, finished\n`);
    }, 60_000 + STEPS * 3_000); // the limit grows with the number of steps
  }
});
