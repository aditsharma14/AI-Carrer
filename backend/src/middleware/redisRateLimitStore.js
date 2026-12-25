const { errorMessage } = require('../lib/errorMessage');
const logger = require('../config/logger');

// A rate-limit store for express-rate-limit that keeps its counters in Redis, so the limit
// holds across every API instance instead of each process counting on its own.
// It uses the connection the app already has (config/redis.js): no new package.
//
// One Lua script does the increment and sets the expiry in the same step, so a counter can
// never be left without an expiry (a key that never expires would block a client for good).
//
// FAIL OPEN. A rate limiter protects the service; it must not become the reason it is down.
// When Redis cannot be reached the request is let through and a warning is logged (at most
// once per WARN_EVERY_MS, so an outage does not flood the log). The cost is that limits are
// not enforced until Redis is back; that is the trade-off, chosen on purpose.
const INCREMENT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then redis.call('PEXPIRE', KEYS[1], ARGV[1]); ttl = tonumber(ARGV[1]) end
return { hits, ttl }
`;

const WARN_EVERY_MS = 30 * 1000;

class RedisRateLimitStore {
  // client: an ioredis instance, or a function returning one (resolved on first use, so
  // building a limiter does not by itself open a connection).
  /**
   * @param {{ client?: any, prefix?: string }} [options]
   */
  constructor({ client, prefix = 'rl:' } = {}) {
    this.clientOrGetter = client;
    this.prefix = prefix;
    this.windowMs = 60 * 1000;
    this.lastWarnAt = 0;
    // The same store object may be shared by several limiters (express-rate-limit keeps
    // per-limiter state in init); `localKeys` tells it each limiter needs its own prefix.
    this.localKeys = false;
  }

  /**
   * @param {{ windowMs: number; }} options
   */
  init(options) {
    this.windowMs = options.windowMs;
  }

  get client() {
    return typeof this.clientOrGetter === 'function' ? this.clientOrGetter() : this.clientOrGetter;
  }

  /**
   * @param {any} key
   */
  key(key) {
    return `${this.prefix}${key}`;
  }

  /**
   * @param {unknown} err
   */
  warn(err) {
    const now = Date.now();
    if (now - this.lastWarnAt < WARN_EVERY_MS) return;
    this.lastWarnAt = now;
    logger.warn('rate limit store unavailable; letting requests through until Redis is back', { error: errorMessage(err) });
  }

  /**
   * @param {any} key
   */
  async increment(key) {
    try {
      const [totalHits, ttl] = await this.client.eval(INCREMENT, 1, this.key(key), String(this.windowMs));
      return { totalHits: Number(totalHits), resetTime: new Date(Date.now() + Math.max(Number(ttl), 0)) };
    } catch (err) {
      this.warn(err);
      // Counts as the first hit of a fresh window: below any limit, so the request passes.
      return { totalHits: 1, resetTime: new Date(Date.now() + this.windowMs) };
    }
  }

  // The count and the time left, without adding to it. undefined when there is none (or Redis is down: fail open).
  /**
   * @param {any} key
   */
  async get(key) {
    try {
      const [hits, ttl] = await this.client.multi().get(this.key(key)).pttl(this.key(key)).exec().then((/** @type {any[]} */ r) => [r[0][1], r[1][1]]);
      if (hits === null || hits === undefined) return undefined;
      return { totalHits: Number(hits), resetTime: new Date(Date.now() + Math.max(Number(ttl), 0)) };
    } catch (err) {
      this.warn(err);
      return undefined;
    }
  }

  /**
   * @param {any} key
   */
  async decrement(key) {
    try {
      await this.client.decr(this.key(key));
    } catch (err) {
      this.warn(err);
    }
  }

  /**
   * @param {any} key
   */
  async resetKey(key) {
    try {
      await this.client.del(this.key(key));
    } catch (err) {
      this.warn(err);
    }
  }
}

module.exports = RedisRateLimitStore;
