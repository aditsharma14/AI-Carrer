import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sessionCache = require('../src/modules/identity/sessionCache');
const Session = require('../src/modules/identity/session.model');
const sessionRepository = require('../src/modules/identity/session.repository');

// What a request may skip reading from the database (a session seen active a moment ago), and the proof that every way a session ends
// forgets it at once. Without the second, a signed-out device would keep its access for the whole cache time.
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  sessionCache.setTtlMs(1000);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionCache.setTtlMs(0);
});

describe('the session cache', () => {
  it('knows a session as active until its time is over, by the id as text', () => {
    expect(sessionCache.isKnownActive('s1')).toBe(false);
    sessionCache.markActive({ toString: () => 's1' });
    expect(sessionCache.isKnownActive('s1')).toBe(true);
    expect(sessionCache.isKnownActive('s2')).toBe(false);
    vi.advanceTimersByTime(999);
    expect(sessionCache.isKnownActive('s1')).toBe(true);
    vi.advanceTimersByTime(1);
    expect(sessionCache.isKnownActive('s1')).toBe(false); // at the moment it ends, not a moment later
  });

  it('forgets everything on clear, and when the time is changed', () => {
    sessionCache.markActive('a');
    sessionCache.markActive('b');
    sessionCache.clear();
    expect([sessionCache.isKnownActive('a'), sessionCache.isKnownActive('b')]).toEqual([false, false]);
    sessionCache.markActive('a');
    sessionCache.setTtlMs(1000);
    expect(sessionCache.isKnownActive('a')).toBe(false);
  });

  it('is off when the time is zero or less: nothing is remembered', () => {
    for (const ttl of [0, -5]) {
      sessionCache.setTtlMs(ttl);
      sessionCache.markActive('a');
      expect(sessionCache.isKnownActive('a')).toBe(false);
      sessionCache.setTtlMs(1000); // nothing was stored under the old time either
      expect(sessionCache.isKnownActive('a')).toBe(false);
    }
  });

  it('is emptied when it holds 10000 sessions and another arrives, so it cannot grow without end', () => {
    for (let i = 0; i < 10000; i++) sessionCache.markActive(`s${i}`);
    expect(sessionCache.isKnownActive('s0')).toBe(true);
    expect(sessionCache.isKnownActive('s9999')).toBe(true);
    sessionCache.markActive('one-more');
    expect(sessionCache.isKnownActive('s0')).toBe(false);
    expect(sessionCache.isKnownActive('one-more')).toBe(true);
  });
});

describe('every way a session ends makes the cache forget it', () => {
  const ends = {
    revokeFamily: [() => sessionRepository.revokeFamily('fam'), 'updateMany'],
    revokeOne: [() => sessionRepository.revokeOne('s1', 'u1'), 'updateOne'],
    revokeAllForUser: [() => sessionRepository.revokeAllForUser('u1'), 'updateMany'],
    deleteAllForUser: [() => sessionRepository.deleteAllForUser('u1'), 'deleteMany'],
  };
  it.each(Object.keys(ends))('%s', async (name) => {
    const [run, method] = ends[name];
    const spy = vi.spyOn(Session, method).mockResolvedValue({ modifiedCount: 1 });
    sessionCache.markActive('s1');
    const result = await run();
    expect(result).toEqual({ modifiedCount: 1 });
    expect(sessionCache.isKnownActive('s1')).toBe(false);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('asks only for sessions that are not yet revoked, and passes the transaction on', async () => {
    const many = vi.spyOn(Session, 'updateMany').mockResolvedValue({});
    const S = { id: 'tx' };
    await sessionRepository.revokeAllForUser('u1', { session: S });
    expect(many).toHaveBeenLastCalledWith({ userId: 'u1', revokedAt: null }, { $set: { revokedAt: expect.any(Date) } }, { session: S });
    await sessionRepository.revokeFamily('fam');
    expect(many).toHaveBeenLastCalledWith({ familyId: 'fam', revokedAt: null }, { $set: { revokedAt: expect.any(Date) } });
    const one = vi.spyOn(Session, 'updateOne').mockResolvedValue({});
    await sessionRepository.revokeOne('s1', 'u1');
    expect(one).toHaveBeenCalledWith({ _id: 's1', userId: 'u1', revokedAt: null }, { $set: { revokedAt: expect.any(Date) } });
    const del = vi.spyOn(Session, 'deleteMany').mockResolvedValue({});
    await sessionRepository.deleteAllForUser('u1', { session: S });
    expect(del).toHaveBeenCalledWith({ userId: 'u1' }, { session: S });
  });

  it('creates inside the transaction it is given and returns the row, and rotates only from the hash that was presented', async () => {
    const S = { id: 'tx' };
    const create = vi.spyOn(Session, 'create').mockResolvedValue([{ _id: 'new' }]);
    await expect(sessionRepository.create({ userId: 'u1' }, { session: S })).resolves.toEqual({ _id: 'new' });
    expect(create).toHaveBeenCalledWith([{ userId: 'u1' }], { session: S });
    const find = vi.spyOn(Session, 'findOneAndUpdate').mockResolvedValue({ _id: 's1' });
    const exp = new Date();
    await sessionRepository.rotate('s1', 'old', 'new', exp);
    expect(find).toHaveBeenCalledWith({ _id: 's1', tokenHash: 'old', revokedAt: null }, { $set: { tokenHash: 'new', lastUsedAt: expect.any(Date), expiresAt: exp } }, { returnDocument: 'after' });
  });
});
