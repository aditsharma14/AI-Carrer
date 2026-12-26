// D3: cache correctness. Stampede protection and negative caching in the AI cache, the TTL and invalidation matrix as a checked
// table, and a call-site audit so a new cache key cannot be added without saying why it cannot cross tenants.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { cacheConnection } = require('../src/config/redis');
const aiCache = require('../src/ai/cache/aiCache');
const membershipCache = require('../src/modules/identity/membershipCache');
const sessionCache = require('../src/modules/identity/sessionCache');

afterEach(() => { vi.restoreAllMocks(); membershipCache.setTtlMs(0); sessionCache.setTtlMs(0); });

function fakeRedis() {
  const store = new Map();
  const ttls = new Map();
  vi.spyOn(cacheConnection, 'get').mockImplementation(async (k) => store.get(k) ?? null);
  vi.spyOn(cacheConnection, 'set').mockImplementation(async (k, v, _ex, ttl) => { store.set(k, v); ttls.set(k, ttl); return 'OK'; });
  return { store, ttls };
}
const tick = () => new Promise((r) => setTimeout(r, 5));

describe('stampede protection', () => {
  it('50 concurrent callers on a cold key run the computation once and all get its answer', async () => {
    fakeRedis();
    let calls = 0;
    const compute = async () => { calls += 1; await tick(); return { n: calls }; };
    const results = await Promise.all(Array.from({ length: 50 }, () => aiCache.withCache('hot', 60, compute)));
    expect(calls).toBe(1);
    expect(new Set(results.map((r) => r.n))).toEqual(new Set([1]));
  });
  it('different keys do not wait for each other', async () => {
    fakeRedis();
    let calls = 0;
    await Promise.all(['a', 'b', 'c'].map((k) => aiCache.withCache(k, 60, async () => { calls += 1; await tick(); return k; })));
    expect(calls).toBe(3);
  });
  it('a failed computation is not remembered: the next caller tries again', async () => {
    fakeRedis();
    await expect(aiCache.withCache('flaky', 60, async () => { throw new Error('model down'); })).rejects.toThrow('model down');
    await expect(aiCache.withCache('flaky', 60, async () => 'fine')).resolves.toBe('fine');
  });
  it('the flight ends when it settles: a later call reads the cache and does not compute', async () => {
    fakeRedis();
    let calls = 0;
    await aiCache.withCache('once', 60, async () => { calls += 1; return 1; });
    await aiCache.withCache('once', 60, async () => { calls += 1; return 2; });
    expect(calls).toBe(1);
  });
});

describe('negative caching (opt in)', () => {
  it('an empty answer is kept for the short TTL and a real one for the long TTL', async () => {
    const { ttls } = fakeRedis();
    const opts = { negativeTtlSeconds: 30, isNegative: (r) => !r || r.items.length === 0 };
    await aiCache.withCache('empty', 3600, async () => ({ items: [] }), opts);
    await aiCache.withCache('full', 3600, async () => ({ items: [1] }), opts);
    const byKey = Object.fromEntries([...ttls].map(([k, v]) => [k.split(':').pop(), v]));
    expect(byKey).toEqual({ empty: 30, full: 3600 });
  });
  it('without the option nothing changes: every answer gets the one TTL', async () => {
    const { ttls } = fakeRedis();
    await aiCache.withCache('plain', 3600, async () => ({ items: [] }));
    expect([...ttls.values()]).toEqual([3600]);
  });
});

describe('the in-process caches are bounded and invalidated', () => {
  it('membership cache: a value is reused within the TTL, and invalidate() drops it at once', async () => {
    membershipCache.setTtlMs(60_000);
    let loads = 0;
    const load = async () => { loads += 1; return [{ role: 'recruiter' }]; };
    await membershipCache.getOrLoad('u1', load);
    await membershipCache.getOrLoad('u1', load);
    expect(loads).toBe(1);
    membershipCache.invalidate('u1');
    await membershipCache.getOrLoad('u1', load);
    expect(loads).toBe(2);
  });
  it('membership cache: one user\'s entry is never returned for another user', async () => {
    membershipCache.setTtlMs(60_000);
    expect(await membershipCache.getOrLoad('alice', async () => 'alice-data')).toBe('alice-data');
    expect(await membershipCache.getOrLoad('bob', async () => 'bob-data')).toBe('bob-data');
    expect(await membershipCache.getOrLoad('alice', async () => 'WRONG')).toBe('alice-data');
  });
  it('TTL 0 turns both caches off', async () => {
    membershipCache.setTtlMs(0);
    let loads = 0;
    await membershipCache.getOrLoad('u', async () => { loads += 1; });
    await membershipCache.getOrLoad('u', async () => { loads += 1; });
    expect(loads).toBe(2);
    sessionCache.setTtlMs(0);
    sessionCache.markActive('s1');
    expect(sessionCache.isKnownActive('s1')).toBe(false);
  });
});

describe('a stale read cannot cross tenants: every AI cache call site is classified', () => {
  const SRC = path.resolve(__dirname, '../src');
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.js') ? [path.join(d, e.name)] : []));
  // key shape -> why one tenant's entry cannot be served to another
  const CALL_SITES = {
    'modules/matching/matching.service.js': 'key holds the job id and the resume id: each belongs to exactly one tenant (an ObjectId is globally unique)',
    'queue/processors/candidateRanking.processor.js': 'the same key as matching.service.js, written by the pre-warm job',
    'modules/retrieval/queryEmbedding.js': 'key is a hash of the normalised query text and the value a pure function of that text: no tenant data in or out',
    'modules/retrieval/seekerMatching.js': 'a throttle marker keyed by the owner id (a set-once flag, no data)',
  };
  it('the only files that call withCache are the four reviewed ones', () => {
    const users = walk(SRC).map((f) => path.relative(SRC, f).replace(/\\/g, '/')).filter((rel) => rel !== 'ai/cache/aiCache.js' && /\bwithCache\(/.test(fs.readFileSync(path.join(SRC, rel), 'utf8')));
    expect(users.sort()).toEqual(Object.keys(CALL_SITES).sort());
  });
  it('the summary key names the job, the resume and the resume\'s current version', async () => {
    const resumeRepository = require('../src/modules/resumes/resume.repository');
    const spy = vi.spyOn(resumeRepository, 'findByIdScoped').mockResolvedValue({ currentVersionId: { _id: 'v2' } });
    const { candidateSummaryKey } = require('../src/modules/matching/candidateSummaryKey');
    expect(await candidateSummaryKey('job1', { resumeId: 'r1', candidateOrgId: 'o1' }, { matchResult: { score: 1 } })).toMatch(/^candidate-summary:job1:r1:v2:[0-9a-f]{16}$/);
    spy.mockRestore();
  });
  it('the keys that carry tenant-owned data name an owned id', () => {
    for (const f of ['modules/matching/matching.service.js', 'queue/processors/candidateRanking.processor.js']) {
      expect(fs.readFileSync(path.join(SRC, f), 'utf8')).toMatch(/await candidateSummaryKey\(jobId, application, \{/); // one builder at both call sites; it names the resume id and its current version
    }
  });
  it('the cache key is namespaced by provider and model, so a stub answer is never served after a real model is switched on', async () => {
    const { store } = fakeRedis();
    await aiCache.withCache('ns', 60, async () => 1);
    expect([...store.keys()][0]).toMatch(/^ai:[^:]+:[^:]+:[^:]+:[^:]+:ns$/);
  });
});
