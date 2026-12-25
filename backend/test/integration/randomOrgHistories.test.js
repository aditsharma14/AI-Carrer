import { describe, it, expect, beforeAll, afterEach, afterAll, vi } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';

process.env.ACCOUNT_TOKEN_MAX_PER_HOUR = '100000';
const require = createRequire(import.meta.url);
const { startHarness } = require('./support/harness');
const { createUser, createOrganization, createMembership } = require('./support/factories');

// RANDOM HISTORIES OF AN ORGANIZATION against an independent model (master plan item 12, second part). Five to eight people, one organization.
// A seeded random list of what they do: sign in, refresh, sign out everywhere, invite, accept, change a role, remove, demote themselves,
// delete their account; and, now and then, TWO ADMINISTRATORS ACTING AT ONCE. The model below is plain data and rules, written without
// calling the app. After every step the real server is asked, for every person:
//   - is each session the model calls alive answered 200 on /auth/me, and each dead one 401 (and its refresh cookie refused);
//   - does the list of their memberships match the model, and does the organization answer them exactly as the model says
//     (member: settings 200; not a member: 403; administrator: the admin-only route passes the permission check, anyone else gets 403);
//   - and, in the database itself: an organization that has any member has an active administrator.
// "Two at once" is forced, not hoped for: the first request is held just before its transaction by a hook, the second runs to the end, then the
// first is let go. So the first one's permission check happened before the second changed anything and its transaction happens after it: the
// order is known, and the model applies the second and then the first.
//
//   RANDOM_HISTORY_SEED   one seed to replay (printed with every failure)
//   RANDOM_HISTORY_STEPS  steps per seed; the default is short enough for CI; the test's time limit grows with it
const STEPS = Number(process.env.RANDOM_HISTORY_STEPS) || 80;
const SEEDS = process.env.RANDOM_HISTORY_SEED ? [Number(process.env.RANDOM_HISTORY_SEED)] : [11, 12, 13];
const PASSWORD = 'a-long-enough-password';
const ROLES = ['org_admin', 'org_admin', 'recruiter', 'hiring_manager']; // administrators are drawn more often, so there are often two to act at once
const MAX_PEOPLE = 8;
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

describe('random histories of an organization against a model', () => {
  let harness;
  let transaction;
  let realRun;
  let counter = 0;
  const stats = {}; // how often each kind of step ran, and how many answers were refusals: a history that never refuses proves little
  const count = (key) => { stats[key] = (stats[key] || 0) + 1; };

  beforeAll(async () => {
    harness = await startHarness();
    transaction = require('../../src/lib/transaction');
    realRun = transaction.run;
  });
  afterAll(async () => harness.stop());
  afterEach(() => vi.restoreAllMocks());

  const db = (name) => harness.mongoose.model(name).collection;
  const oid = (hex) => harness.mongoose.Types.ObjectId.createFromHexString(String(hex));
  const COOKIE = (res) => res.cookies.find((c) => c.startsWith('refreshToken='))?.split(';')[0];

  // ---- the model: people, one organization, invitations -----------------------------------------------------------------------------
  // member.status is 'active' or 'invited'. Rules, each from the documentation of the feature, not from the code:
  //  - only an active administrator may invite, change a role or remove; the last active administrator cannot be demoted or removed;
  //  - an administrator who is demoted or removed, or whose account is deleted, loses the invitations they sent (they stop being acceptable);
  //  - deleting an account is refused for the only administrator of an organization that has other members (active or invited).
  const isAdmin = (m, p) => m.members.get(p)?.status === 'active' && m.members.get(p).role === 'org_admin';
  const activeAdmins = (m) => [...m.members].filter(([, v]) => v.status === 'active' && v.role === 'org_admin').map(([p]) => p);
  // what someone sent goes with their power to send it: the invited memberships are deleted (inviteWithdrawal.js)
  const withdrawFrom = (m, p) => m.invites.forEach((i) => {
    if (i.by !== p || !i.alive) return;
    i.alive = false;
    if (m.members.get(i.to)?.status === 'invited') m.members.delete(i.to);
  });

  /** Applies one action to the model; returns 'ok' or 'refused'. */
  function apply(m, action) {
    const { who, kind, target, role } = action;
    if (m.deleted.has(who)) return 'refused';
    if (kind === 'role' || kind === 'remove' || kind === 'invite') {
      if (!isAdmin(m, who)) return 'refused';
    }
    if (kind === 'role' || kind === 'remove') {
      const t = m.members.get(target);
      if (!t && kind === 'remove') return 'ok'; // not a member (or already gone): nothing to remove, and nothing to report
      if (!t || (kind === 'role' && t.status === 'invited')) return 'refused';
      if (kind === 'role' && t.role === role) return 'ok';
      const wasAdmin = t.status === 'active' && t.role === 'org_admin';
      if (wasAdmin && activeAdmins(m).length === 1) return 'refused'; // the last administrator
      if (kind === 'remove') m.members.delete(target);
      else t.role = role;
      if (wasAdmin && (kind === 'remove' || role !== 'org_admin')) withdrawFrom(m, target);
      return 'ok';
    }
    if (kind === 'invite') {
      const there = m.members.get(target);
      if (there?.status === 'active') return 'ok'; // the answer is the same for a person who already belongs: it must not reveal that (ADR 0037)
      m.invites.forEach((i) => { if (i.to === target) i.alive = false; }); // inviting again replaces the earlier invitation, role and sender
      m.members.set(target, { status: 'invited', role });
      m.invites.push({ id: null, by: who, to: target, role, alive: true });
      return 'ok';
    }
    if (kind === 'accept') {
      const inv = m.invites.find((i) => i.to === who && i.alive);
      if (!inv || m.members.get(who)?.status !== 'invited') return 'refused';
      m.members.set(who, { status: 'active', role: inv.role });
      m.invites.forEach((i) => { if (i.to === who) i.alive = false; });
      return 'ok';
    }
    if (kind === 'delete') {
      const mine = m.members.get(who);
      if (mine?.status === 'active' && mine.role === 'org_admin' && activeAdmins(m).length === 1 && m.members.size > 1) return 'refused';
      if (mine?.status === 'active' && mine.role === 'org_admin') withdrawFrom(m, who);
      m.members.delete(who);
      m.deleted.add(who);
      return 'ok';
    }
    throw new Error(`unknown action ${kind}`);
  }

  // ---- people ----------------------------------------------------------------------------------------------------------------------
  async function newPerson(world) {
    counter += 1;
    const user = await createUser(harness.mongoose, { password: PASSWORD, name: `P${counter}`, email: `ro${RUN}-${counter}@random-org.test` });
    await db('User').updateOne({ _id: user.id }, { $set: { emailVerifiedAt: new Date() } });
    const person = { index: world.people.length, id: String(user.id), email: user.email, sessions: [] };
    world.people.push(person);
    return person;
  }

  async function signIn(person) {
    const res = await harness.request('POST', '/auth/login', { body: { email: person.email, password: PASSWORD } });
    expect(res.status, `sign in ${person.email}`).toBe(200);
    person.sessions.push({ token: res.body.accessToken, cookie: COOKIE(res), alive: true });
  }
  const live = (p) => p.sessions.find((s) => s.alive);
  const as = (p, method, path, opts = {}) => harness.request(method, path, { token: live(p).token, orgId: opts.noOrg ? undefined : opts.orgId, ...opts });

  async function membershipIdOf(world, idx) {
    const row = await db('Membership').findOne({ orgId: oid(world.orgId), userId: oid(world.people[idx].id) });
    return row ? String(row._id) : null;
  }

  // ---- how an action is sent to the real server -------------------------------------------------------------------------------------
  async function send(world, action) {
    const p = world.people[action.who];
    if (!live(p)) return null; // nobody signed in: cannot act
    const o = { orgId: world.orgId };
    if (action.kind === 'role' || action.kind === 'remove') {
      const membershipId = await membershipIdOf(world, action.target);
      const path = `/organizations/members/${membershipId || oid('0'.repeat(24))}`;
      return action.kind === 'role' ? as(p, 'PATCH', path, { ...o, body: { role: action.role } }) : as(p, 'DELETE', path, o);
    }
    if (action.kind === 'invite') return as(p, 'POST', '/organizations/invites', { ...o, body: { email: world.people[action.target].email, role: action.role } });
    if (action.kind === 'accept') {
      const list = await as(p, 'GET', '/invites', { noOrg: true });
      const item = list.body?.items?.[0];
      return item ? as(p, 'POST', `/invites/${item.id}/accept`, { noOrg: true }) : { status: 404 };
    }
    if (action.kind === 'delete') return as(p, 'DELETE', '/users/me', { noOrg: true, body: { password: PASSWORD, confirm: 'DELETE' } });
    throw new Error(`unknown action ${action.kind}`);
  }

  // Holds the request just before its transaction; `release` lets it go and returns its response (see randomHistories.test.js).
  async function hold(start) {
    let armed = true;
    let reached;
    const arrived = new Promise((resolve) => { reached = resolve; });
    let letGo;
    const gate = new Promise((resolve) => { letGo = resolve; });
    const spy = vi.spyOn(transaction, 'run').mockImplementation(async (fn) => {
      if (armed) { armed = false; reached(); await gate; }
      return realRun(fn);
    });
    const pending = start();
    await Promise.race([arrived, pending.then(() => null)]);
    armed = false;
    return { release: async () => { letGo(); const res = await pending; spy.mockRestore(); return res; } };
  }

  // ---- what must be true after every step -------------------------------------------------------------------------------------------
  async function verify(world, where0) {
    const where = `${where0} [last: ${world.last}]`;
    const m = world.model;
    for (const p of world.people) {
      for (const s of p.sessions) {
        const me = await harness.request('GET', '/auth/me', { token: s.token });
        expect(me.status === 200, `${where}: person ${p.index}, a session the model says is ${s.alive ? 'alive' : 'dead'} was answered ${me.status}`).toBe(s.alive);
      }
      const s = live(p);
      if (!s) continue;
      const mine = await harness.request('GET', '/organizations/my-memberships', { token: s.token });
      const inOrg = mine.body.find((x) => x.orgId === String(world.orgId));
      const expected = m.members.get(p.index);
      const active = expected?.status === 'active';
      expect(Boolean(inOrg), `${where}: person ${p.index} ${active ? 'must be' : 'must not be'} listed as a member`).toBe(active);
      if (active) expect(inOrg.role, `${where}: person ${p.index}'s role`).toBe(expected.role);
      const settings = await harness.request('GET', '/organizations/settings', { token: s.token, orgId: world.orgId });
      expect(settings.status === 200, `${where}: person ${p.index} ${active ? 'must' : 'must not'} reach the organization (got ${settings.status})`).toBe(active);
      const manage = await harness.request('PATCH', '/organizations/settings', { token: s.token, orgId: world.orgId, body: {} });
      expect(manage.status !== 403, `${where}: person ${p.index} ${active && expected.role === 'org_admin' ? 'must' : 'must not'} be allowed to manage (got ${manage.status})`).toBe(active && expected.role === 'org_admin');
    }
    const rows = await db('Membership').find({ orgId: oid(world.orgId) }).toArray();
    const admins = rows.filter((r) => r.status === 'active' && r.role === 'org_admin').length;
    expect(rows.length === 0 || admins >= 1, `${where}: an organization with ${rows.length} members has ${admins} active administrators`).toBe(true);
    expect(rows.length, `${where}: members in the database`).toBe(m.members.size);
  }

  async function startWorld() {
    const organization = await createOrganization(harness.mongoose);
    const world = { orgId: String(organization.id), people: [], model: { members: new Map(), invites: [], deleted: new Set() } };
    for (let i = 0; i < 5; i += 1) {
      const p = await newPerson(world);
      await signIn(p);
      if (i < 3) {
        const role = ['org_admin', 'org_admin', 'recruiter'][i];
        await createMembership(harness.mongoose, { orgId: organization.id, userId: oid(p.id), role });
        world.model.members.set(i, { status: 'active', role });
      }
    }
    return world;
  }

  // ---- choosing a step --------------------------------------------------------------------------------------------------------------
  const pick = (rnd, list) => list[Math.floor(rnd() * list.length)];
  const alivePeople = (w) => w.people.filter((p) => !w.model.deleted.has(p.index));

  async function step(world, rnd, where) {
    const m = world.model;
    const people = alivePeople(world);
    if (!people.length) return;
    const roll = rnd();
    // two administrators at once
    const admins = people.filter((p) => isAdmin(m, p.index) && live(p));
    if (roll < 0.3 && admins.length >= 2) {
      const [a, b] = [pick(rnd, admins), pick(rnd, admins.filter((x) => x !== admins[0]).concat(admins[0]))];
      if (a === b) return;
      const make = (who, other) => pick(rnd, [
        { kind: 'role', who: who.index, target: other.index, role: pick(rnd, ROLES) },
        { kind: 'remove', who: who.index, target: other.index },
        { kind: 'delete', who: who.index },
      ]);
      const first = make(a, b);
      // most of the time the second administrator takes the first one's power away: that is the case the actor check under the lock is for
      const second = rnd() < 0.7 ? pick(rnd, [{ kind: 'role', who: b.index, target: a.index, role: 'recruiter' }, { kind: 'remove', who: b.index, target: a.index }]) : make(b, a);
      const held = await hold(() => send(world, first));
      const ranSecond = await send(world, second);
      const late = await held.release();
      count('two at once');
      // the second request finished before the first one's transaction began: the model applies the second, then the first
      for (const [action, res] of [[second, ranSecond], [first, late]]) {
        const expected = apply(m, action);
        count(`pair ${action.kind} ${expected}`);
        expect(res.status < 300 ? 'ok' : 'refused', `${where}: ${JSON.stringify(action)} answered ${res.status} (${res.text?.slice(0, 120)})`).toBe(expected);
        if (action.kind === 'delete' && expected === 'ok') world.people[action.who].sessions.forEach((s) => { s.alive = false; });
      }
      await verify(world, `${where} (two administrators at once)`);
      return;
    }
    const kinds = ['login', 'refresh', 'logoutAll', 'role', 'remove', 'invite', 'accept', 'delete', 'newcomer'];
    const kind = pick(rnd, kinds.concat(['role', 'invite', 'accept', 'remove']));
    // the ones who may manage act three times in four (a refusal is as informative as a success, but a history of only refusals is not)
    const p = ['role', 'remove', 'invite'].includes(kind) && admins.length && rnd() < 0.75 ? pick(rnd, admins) : pick(rnd, people);
    count(kind);
    if (kind === 'login') await signIn(p);
    else if (kind === 'refresh') {
      const s = p.sessions.find((x) => x.alive && x.cookie);
      if (!s) return;
      await new Promise((r) => setTimeout(r, 1100)); // a refresh token changes only with the clock's second
      const res = await harness.request('POST', '/auth/refresh', { headers: { cookie: s.cookie, 'x-requested-with': 't' } });
      expect(res.status, `${where}: refresh of a live session`).toBe(200);
      s.token = res.body.accessToken;
      const old = s.cookie;
      s.cookie = COOKIE(res);
      // replaying the replaced cookie is refused, and counts as theft: the whole session ends, the new cookie with it
      expect((await harness.request('POST', '/auth/refresh', { headers: { cookie: old, 'x-requested-with': 't' } })).status, `${where}: the replaced cookie is refused`).toBe(401);
      s.alive = false;
      expect((await harness.request('POST', '/auth/refresh', { headers: { cookie: s.cookie, 'x-requested-with': 't' } })).status, `${where}: the new cookie after a replay`).toBe(401);
    } else if (kind === 'logoutAll') {
      if (!live(p)) return;
      const res = await as(p, 'POST', '/auth/logout-all', { noOrg: true, headers: { 'x-requested-with': 't' } });
      expect(res.status, `${where}: sign out everywhere`).toBeLessThan(300);
      for (const s of p.sessions) {
        s.alive = false;
        if (s.cookie) expect((await harness.request('POST', '/auth/refresh', { headers: { cookie: s.cookie, 'x-requested-with': 't' } })).status, `${where}: refresh after sign out everywhere`).toBe(401);
      }
    } else if (kind === 'newcomer') {
      if (world.people.length >= MAX_PEOPLE) return;
      await signIn(await newPerson(world));
    } else {
      const target = pick(rnd, people); // only people who still have an account: inviting a deleted address would send a sign-up link instead
      const action = { kind, who: p.index, target: target.index, role: pick(rnd, ROLES) };
      if (kind === 'delete' && rnd() < 0.5) return; // deleting accounts empties the world quickly: do it half as often
      const res = await send(world, action);
      if (!res) return;
      world.last = `${JSON.stringify(action)} -> ${res.status}`;
      const expected = apply(m, action);
      count(`${kind} ${expected}`);
      expect(res.status < 300 ? 'ok' : 'refused', `${where}: ${JSON.stringify(action)} answered ${res.status} (${res.text?.slice(0, 120)})`).toBe(expected);
      if (kind === 'delete' && expected === 'ok') p.sessions.forEach((s) => { s.alive = false; });
    }
    await verify(world, `${where} (${kind})`);
  }

  for (const seed of SEEDS) {
    it(`seed ${seed}: ${STEPS} steps`, async () => {
      const rnd = prng(seed);
      let done = 0;
      console.log(`random org histories: seed ${seed}, ${STEPS} steps`);
      while (done < STEPS) {
        const world = await startWorld();
        for (let i = 0; i < 40 && done < STEPS; i += 1, done += 1) {
          if (!alivePeople(world).length) break;
          await step(world, rnd, `seed ${seed}, step ${done}`);
        }
      }
      const line = `random org histories: seed ${seed}, ${STEPS} steps, finished: ${JSON.stringify(stats)}\n`;
      console.log(line);
      if (process.env.RANDOM_HISTORY_REPORT) fs.appendFileSync(process.env.RANDOM_HISTORY_REPORT, line); // a passing test's console output is hidden by the runner
    }, 60_000 + STEPS * 6_000); // the limit grows with the number of steps
  }
});
