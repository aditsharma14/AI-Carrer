const crypto = require('node:crypto');
const { singleFlight } = require('./singleFlight');

// Single-flight ACROSS instances (task 13), on Redis: one caller per key computes; the others wait for its result instead of starting
// their own. The leader holds a lock (SET NX PX), publishes the result under `result:<key>` for a short time, and releases the lock only if
// it still owns it (compare-and-delete). If Redis fails, or the leader does not publish in time, the caller computes for itself: this
// protects the backend from a stampede, it never becomes a reason for a request to fail. A failure is not published.
const RELEASE = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/**
 * @param {{ set: (arg0: string, arg1: string, arg2: string, arg3: number, arg4: string | undefined) => Promise<any>; eval: (arg0: string, arg1: number, arg2: string, arg3: string) => Promise<any>; get: (arg0: string) => any; }} redis
 * @param {any} key
 * @param {() => any} compute
 */
async function redisSingleFlight(redis, key, compute, { lockMs = 10_000, resultMs = 3_000, waitMs = 5_000, pollMs = 50, sleep = (/** @type {number | undefined} */ ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, local = true } = {}) {
  // `local: false` skips the in-process layer: what a second API instance sees (used by the tests to stand in for one).
  const run = (/** @type {{ (): Promise<any>; (): any; }} */ fn) => (local ? singleFlight(`rsf:${key}`, fn) : fn());
  return run(async () => {
    const owner = crypto.randomUUID();
    let leader;
    try {
      leader = (await redis.set(`lock:${key}`, owner, 'PX', lockMs, 'NX')) === 'OK';
    } catch {
      return compute(); // Redis is down: compute for ourselves
    }
    if (leader) {
      try {
        const value = await compute();
        await /** @type {any} */ (redis).set(`result:${key}`, JSON.stringify({ value }), 'PX', resultMs).catch(() => {});
        return value;
      } finally {
        await redis.eval(RELEASE, 1, `lock:${key}`, owner).catch(() => {});
      }
    }
    const deadline = now() + waitMs;
    while (now() < deadline) {
      try {
        const hit = await redis.get(`result:${key}`);
        if (hit) return JSON.parse(hit).value;
        if (!(await redis.get(`lock:${key}`))) break; // the leader finished without publishing (it failed): do not wait for nothing
      } catch {
        break;
      }
      await sleep(pollMs);
    }
    return compute();
  });
}

module.exports = { redisSingleFlight };
