import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { spawnWithTimeout } = require('./support/spawnWithTimeout');

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('spawnWithTimeout (what evalCheck.test.js runs the evaluation with)', () => {
  it('returns the output and exit status of a child that finishes in time', async () => {
    const r = await spawnWithTimeout(process.execPath, ['-e', "console.log('out'); console.error('err'); process.exit(3)"], { timeoutMs: 20_000 });
    expect(r).toMatchObject({ status: 3, timedOut: false });
    expect(r.stdout.trim()).toBe('out');
    expect(r.stderr.trim()).toBe('err');
  });

  it('kills a child that does not finish, and says so, instead of waiting for it', async () => {
    const started = Date.now();
    const r = await spawnWithTimeout(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { timeoutMs: 400 });
    expect(r.timedOut).toBe(true);
    expect(r.status).not.toBe(0);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(alive(r.pid)).toBe(false); // the process is gone, not left running
  });

  it('does not block the event loop while the child runs', async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 20);
    await spawnWithTimeout(process.execPath, ['-e', 'setTimeout(() => {}, 300)'], { timeoutMs: 20_000 });
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(3); // with spawnSync this stays 0
  });
});
