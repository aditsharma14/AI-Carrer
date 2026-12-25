import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { EventEmitter } from "node:events";

// Two API processes behind one address, sharing one real Redis: each has its OWN in-flight map (a failureLimit built twice), exactly as
// two processes would. The count of finished failures is in Redis, so it is shared; the cap on requests in flight is per instance.
process.env.RATE_LIMIT_STORE = "redis";
process.env.TRUST_PROXY = "1";
process.env.RATE_LIMIT_LINK_MAX = "";
process.env.RATE_LIMIT_AUTH_MAX = "";

const require = createRequire(import.meta.url);
const { startHarness } = require("./support/harness");

const address = () =>
  `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;
const reply = () =>
  Object.assign(new EventEmitter(), {
    statusCode: 200,
    destroyed: false,
    closed: false,
    socket: {},
    headers: {},
    set(k, v) {
      this.headers[k] = v;
    },
    end() {},
  });
const arrive = (limit, ip) =>
  new Promise((resolve) => {
    const res = reply();
    limit({ ip }, res, (error) => resolve({ res, error }));
  });
const answer = (res, status) => {
  res.statusCode = status;
  res.end();
};
const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce("two API instances behind one address", () => {
  let harness;
  let failureLimit;
  beforeAll(async () => {
    harness = await startHarness();
    ({ failureLimit } = require("../../src/middleware/authLimits"));
  }, 120_000);
  afterAll(async () => {
    await harness.stop();
  });
  const bad = (res) => res.statusCode === 400;
  const settled = () => new Promise((r) => setTimeout(r, 300));

  it("failures are shared: 30 on one instance and 30 on the other close the window on both", async () => {
    const ip = address();
    const a = failureLimit("verifyLink", bad);
    const b = failureLimit("verifyLink", bad);
    for (let i = 0; i < 30; i += 1) answer((await arrive(a, ip)).res, 400);
    for (let i = 0; i < 30; i += 1) answer((await arrive(b, ip)).res, 400);
    await settled();
    expect((await arrive(a, ip)).error?.statusCode).toBe(429);
    expect((await arrive(b, ip)).error?.statusCode).toBe(429);
  });

  it("the cap is per instance: each lets in its own 200 at once, and each refuses its 201st with 503 BUSY", async () => {
    const ip = address();
    const a = failureLimit("verifyLink", bad);
    const b = failureLimit("verifyLink", bad);
    const onA = await Promise.all(
      Array.from({ length: 201 }, () => arrive(a, ip)),
    );
    const onB = await Promise.all(
      Array.from({ length: 201 }, () => arrive(b, ip)),
    );
    for (const set of [onA, onB]) {
      expect(set.filter((o) => !o.error)).toHaveLength(200);
      expect(set.filter((o) => o.error?.statusCode === 503)).toHaveLength(1);
    }
    expect(a.held() + b.held()).toBe(400); // 400 in flight across the two: the cap does not look across instances
    for (const o of [...onA, ...onB]) if (!o.error) answer(o.res, 200);
    expect(a.held() + b.held()).toBe(0);
  });
});
