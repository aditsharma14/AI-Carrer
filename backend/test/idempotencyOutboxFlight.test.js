import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const repo = require('../src/modules/idempotency/idempotency.repository');
const { idempotent } = require('../src/middleware/idempotency.middleware');
const { relayOnce, MAX_ATTEMPTS, backoffMs } = require('../src/modules/outbox/outbox.relay');
const { redisSingleFlight } = require('../src/lib/redisSingleFlight');

// ---- idempotency middleware, against an in-memory repository
function memoryRepo() {
  const rows = new Map();
  const id = (o, u, k) => `${o}|${u}|${k}`;
  vi.spyOn(repo, 'claim').mockImplementation(async (o, u, k, requestHash, lockedUntil) => {
    if (rows.has(id(o, u, k))) throw Object.assign(new Error('dup'), { code: 11000 });
    rows.set(id(o, u, k), { requestHash, state: 'in_progress', lockedUntil });
  });
  vi.spyOn(repo, 'find').mockImplementation(async (o, u, k) => rows.get(id(o, u, k)) || null);
  vi.spyOn(repo, 'takeOver').mockImplementation(async (o, u, k, now, lockedUntil) => {
    const r = rows.get(id(o, u, k));
    if (!r || r.state !== 'in_progress' || r.lockedUntil >= now) return null;
    r.lockedUntil = lockedUntil;
    return r;
  });
  vi.spyOn(repo, 'complete').mockImplementation(async (o, u, k, response) => Object.assign(rows.get(id(o, u, k)), { state: 'done', response }));
  vi.spyOn(repo, 'release').mockImplementation(async (o, u, k) => rows.delete(id(o, u, k)));
  return rows;
}

function call(mw, { key = 'key-12345678', body = { a: 1 }, handler }) {
  return new Promise((resolve) => {
    const req = { method: 'POST', baseUrl: '/jobs', path: '/', body, tenant: { id: 'o1' }, user: { id: 'u1' }, get: (h) => (h === 'Idempotency-Key' ? key : undefined) };
    const headers = {};
    const res = {
      statusCode: 200,
      set(k, v) { headers[k] = v; return this; },
      status(c) { this.statusCode = c; return this; },
      json(b) { resolve({ status: this.statusCode, body: b, headers, ran: !!req.ran }); return this; },
    };
    mw(req, res, (err) => {
      if (err) return resolve({ error: err, headers });
      req.ran = true;
      return handler(req, res);
    });
  });
}
const created = (body = { id: 'job1' }) => (req, res) => res.status(201).json(body);

describe('idempotency middleware', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    memoryRepo();
  });

  it('no header: the handler runs and nothing is stored', async () => {
    const out = await call(idempotent(), { key: null, handler: created() });
    expect(out).toMatchObject({ status: 201, ran: true });
    expect(repo.claim).not.toHaveBeenCalled();
  });

  it('a repeat of the same request gets the stored response and the handler does not run again', async () => {
    const handler = vi.fn(created());
    const mw = idempotent();
    const first = await call(mw, { handler });
    const second = await call(mw, { handler });
    expect(first).toMatchObject({ status: 201, body: { id: 'job1' } });
    expect(second).toMatchObject({ status: 201, body: { id: 'job1' }, headers: { 'Idempotent-Replay': 'true' } });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('the same key with a different body is 422; a malformed key is 400', async () => {
    const mw = idempotent();
    await call(mw, { handler: created() });
    expect((await call(mw, { body: { a: 2 }, handler: created() })).error).toMatchObject({ statusCode: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect((await call(mw, { key: 'short', handler: created() })).error.statusCode).toBe(400);
  });

  it('while the first request is running a repeat is 409 with Retry-After; after the lock lapses one retry takes over', async () => {
    let t = 1_000_000;
    const mw = idempotent({ now: () => t });
    const hang = () => {};
    void call(mw, { handler: hang }); // first request never answers
    await new Promise((r) => setTimeout(r, 5));
    const busy = await call(mw, { handler: created() });
    expect(busy.error).toMatchObject({ statusCode: 409 });
    expect(busy.headers['Retry-After']).toBe('1');
    t += 61_000; // the first request died: its lock lapsed
    const retry = await call(mw, { handler: created({ id: 'job2' }) });
    expect(retry).toMatchObject({ status: 201, body: { id: 'job2' }, ran: true });
  });

  it('a 5xx is not stored (the retry runs); a 4xx is', async () => {
    const mw = idempotent();
    const fail = (req, res) => res.status(500).json({ error: 'boom' });
    await call(mw, { handler: fail });
    const retry = await call(mw, { handler: created() });
    expect(retry).toMatchObject({ status: 201, ran: true });
    const bad = (req, res) => res.status(409).json({ error: 'already applied' });
    await call(mw, { key: 'key-87654321', handler: bad });
    expect(await call(mw, { key: 'key-87654321', handler: created() })).toMatchObject({ status: 409, headers: { 'Idempotent-Replay': 'true' } });
  });
});

// ---- outbox relay, against an in-memory repository
function outboxRepo(rows) {
  return {
    claimDue: async (now, lease) => {
      const r = rows.find((x) => x.status === 'pending' && x.availableAt <= now);
      if (!r) return null;
      r.availableAt = new Date(now.getTime() + lease);
      r.attempts += 1;
      return { ...r };
    },
    markSent: async (id) => void Object.assign(rows.find((x) => x._id === id), { status: 'sent' }),
    retryLater: async (id, at, e) => void Object.assign(rows.find((x) => x._id === id), { availableAt: at, lastError: e }),
    markDead: async (id, e) => void Object.assign(rows.find((x) => x._id === id), { status: 'dead', lastError: e }),
  };
}
const row = (over = {}) => ({ _id: 'r1', orgId: 'o1', type: 'application.created', payload: { n: 1 }, status: 'pending', attempts: 0, availableAt: new Date(0), ...over });

describe('outbox relay', () => {
  it('delivers a due row once; a second pass delivers nothing', async () => {
    const rows = [row()];
    const handler = vi.fn(async () => {});
    const opts = { repository: outboxRepo(rows), now: () => new Date(1000) };
    expect(await relayOnce({ 'application.created': handler }, opts)).toMatchObject({ sent: 1 });
    expect(await relayOnce({ 'application.created': handler }, opts)).toMatchObject({ sent: 0 });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(rows[0].status).toBe('sent');
  });

  it('a failing handler is retried with backoff (not before it is due), then parked as dead after the last attempt', async () => {
    const rows = [row()];
    const handler = vi.fn(async () => {
      throw new Error('down');
    });
    let t = 1000;
    const opts = { repository: outboxRepo(rows), now: () => new Date(t) };
    expect(await relayOnce({ 'application.created': handler }, opts)).toMatchObject({ retried: 1 });
    expect(await relayOnce({ 'application.created': handler }, opts)).toMatchObject({ retried: 0, sent: 0 }); // not due yet
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
      t += 3 * 60 * 60_000;
      await relayOnce({ 'application.created': handler }, opts);
    }
    expect(rows[0]).toMatchObject({ status: 'dead', attempts: MAX_ATTEMPTS, lastError: 'down' });
    expect(backoffMs(1)).toBe(60_000);
    expect(backoffMs(30)).toBe(3_600_000);
  });

  it('a row of an unknown type is retried and finally parked, never silently dropped', async () => {
    const rows = [row({ type: 'mystery' })];
    const out = await relayOnce({}, { repository: outboxRepo(rows), now: () => new Date(1000) });
    expect(out).toMatchObject({ unknownType: 1, retried: 1 });
    expect(rows[0].status).toBe('pending');
  });

  it('a relay that dies after the handler ran leaves the row pending: the next relay delivers it again (at least once)', async () => {
    const rows = [row()];
    const repoWithCrash = { ...outboxRepo(rows), markSent: async () => { throw new Error('crash before markSent'); } };
    const handler = vi.fn(async () => {});
    await relayOnce({ 'application.created': handler }, { repository: repoWithCrash, now: () => new Date(1000) });
    await relayOnce({ 'application.created': handler }, { repository: outboxRepo(rows), now: () => new Date(1000 + 61_000) });
    expect(handler).toHaveBeenCalledTimes(2);
    expect(rows[0].status).toBe('sent');
  });
});

// ---- Redis single-flight, against a fake Redis shared by two "instances"
function fakeRedis() {
  const m = new Map();
  return {
    m,
    set: async (k, v, ...opts) => {
      if (opts.includes('NX') && m.has(k)) return null;
      m.set(k, v);
      return 'OK';
    },
    get: async (k) => m.get(k) ?? null,
    eval: async (script, n, k, owner) => (m.get(k) === owner ? (m.delete(k), 1) : 0),
  };
}

describe('redisSingleFlight', () => {
  const instant = { sleep: () => new Promise((r) => setTimeout(r, 1)), local: false };

  it('two instances asking at once compute once between them; the follower gets the leader\'s value', async () => {
    const redis = fakeRedis();
    let computed = 0;
    let release;
    const gate = new Promise((r) => (release = r));
    const compute = async () => {
      computed += 1;
      await gate;
      return 42;
    };
    const a = redisSingleFlight(redis, 'k', compute, instant);
    const b = redisSingleFlight(redis, 'k', compute, instant);
    await new Promise((r) => setTimeout(r, 5));
    release();
    expect(await Promise.all([a, b])).toEqual([42, 42]);
    expect(computed).toBe(1);
    expect(redis.m.has('lock:k')).toBe(false); // the leader released its lock
  });

  it('a failing leader publishes nothing; the follower computes for itself instead of waiting for nothing', async () => {
    const redis = fakeRedis();
    let n = 0;
    const compute = async () => {
      n += 1;
      if (n === 1) {
        await new Promise((r) => setTimeout(r, 10));
        throw new Error('leader failed');
      }
      return 'ok';
    };
    const leader = redisSingleFlight(redis, 'k2', compute, instant);
    const follower = redisSingleFlight(redis, 'k2', compute, { ...instant, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), pollMs: 5 });
    await expect(leader).rejects.toThrow('leader failed');
    expect(await follower).toBe('ok');
  });

  it('Redis down: the caller computes for itself, and a lock it does not own is not released', async () => {
    const dead = { set: async () => { throw new Error('ECONNREFUSED'); } };
    expect(await redisSingleFlight(dead, 'k3', async () => 7, instant)).toBe(7);
    const redis = fakeRedis();
    redis.m.set('lock:k4', 'someone-else');
    redis.m.set('result:k4', JSON.stringify({ value: 'theirs' }));
    expect(await redisSingleFlight(redis, 'k4', async () => 'mine', instant)).toBe('theirs');
    expect(redis.m.get('lock:k4')).toBe('someone-else');
  });

  it('without the instance flag, callers in one process collapse to one computation', async () => {
    const redis = fakeRedis();
    let n = 0;
    const compute = async () => {
      n += 1;
      await new Promise((r) => setTimeout(r, 5));
      return n;
    };
    expect(await Promise.all([redisSingleFlight(redis, 'k5', compute), redisSingleFlight(redis, 'k5', compute)])).toEqual([1, 1]);
  });
});
