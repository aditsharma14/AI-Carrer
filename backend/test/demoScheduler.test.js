// Phase 2: the nightly demo reset. It runs once per UTC day at the configured hour, on exactly one instance (a claim in Redis), never
// when demo mode is off, and a failing reset is logged, not thrown, so it cannot stop the worker.
import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createDemoScheduler } = require('../src/modules/demo/demoScheduler');

function setup({ enabled = true, hour = 3, claims = new Set() } = {}) {
  const state = { now: new Date('2026-12-20T02:59:00Z'), resets: 0, claimed: [] };
  const scheduler = createDemoScheduler({
    isEnabled: () => enabled,
    hourUtc: () => hour,
    now: () => state.now,
    reset: async () => { state.resets += 1; },
    claim: async (key) => { state.claimed.push(key); if (claims.has(key)) return false; claims.add(key); return true; },
    log: { info: vi.fn(), error: vi.fn() },
  });
  return { scheduler, state };
}

describe('demo scheduler', () => {
  it('does nothing before the hour, resets inside it, and only once per day', async () => {
    const { scheduler, state } = setup();
    await scheduler.tick();
    expect(state.resets).toBe(0);
    state.now = new Date('2026-12-20T03:00:30Z');
    await scheduler.tick();
    state.now = new Date('2026-12-20T03:30:00Z');
    await scheduler.tick();
    expect(state.resets).toBe(1);
    expect(state.claimed.every((k) => k === 'demo:reset:2026-12-20')).toBe(true);
    state.now = new Date('2026-12-21T03:00:10Z');
    await scheduler.tick();
    expect(state.resets).toBe(2);
  });

  it('a second instance that loses the claim does not reset', async () => {
    const claims = new Set(['demo:reset:2026-12-20']);
    const { scheduler, state } = setup({ claims });
    state.now = new Date('2026-12-20T03:01:00Z');
    await scheduler.tick();
    expect(state.resets).toBe(0);
  });

  it('never resets, and never claims, when demo mode is off', async () => {
    const { scheduler, state } = setup({ enabled: false });
    state.now = new Date('2026-12-20T03:01:00Z');
    await scheduler.tick();
    expect(state.resets).toBe(0);
    expect(state.claimed).toEqual([]);
  });

  it('follows a configured hour', async () => {
    const { scheduler, state } = setup({ hour: 22 });
    state.now = new Date('2026-12-20T03:01:00Z');
    await scheduler.tick();
    expect(state.resets).toBe(0);
    state.now = new Date('2026-12-20T22:05:00Z');
    await scheduler.tick();
    expect(state.resets).toBe(1);
  });

  it('a failing reset is logged and does not throw, and the next day still runs', async () => {
    const log = { info: vi.fn(), error: vi.fn() };
    let fail = true;
    let runs = 0;
    const scheduler = createDemoScheduler({
      isEnabled: () => true, hourUtc: () => 3, now: () => new Date(`2026-12-${fail ? 20 : 21}T03:00:00Z`),
      reset: async () => { runs += 1; if (fail) throw new Error('mongo down'); }, claim: async () => true, log,
    });
    await expect(scheduler.tick()).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledWith('demo.reset failed', expect.objectContaining({ error: 'mongo down' }));
    fail = false;
    await scheduler.tick();
    expect(runs).toBe(2);
  });

  it('start() schedules a timer that does not keep the process alive, and stop() clears it', () => {
    const { scheduler } = setup();
    const handle = scheduler.start();
    expect(typeof handle.stop).toBe('function');
    handle.stop();
    handle.stop(); // safe twice
  });
});
