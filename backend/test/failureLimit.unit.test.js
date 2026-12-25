import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { failureLimit } = require("../src/middleware/authLimits");

// Memory store (NODE_ENV=test): the counting rules of a limit on FAILURES, without a network.
const reply = () =>
  Object.assign(new EventEmitter(), {
    statusCode: 200,
    writableFinished: false,
    headers: {},
    set(k, v) {
      this.headers[k] = v;
    },
  });
const arrive = (limit, ip = "10.1.1.1") =>
  new Promise((resolve) => {
    const res = reply();
    limit({ ip }, res, (error) => resolve({ res, error }));
  });
const finish = async (res, status) => {
  res.statusCode = status;
  res.writableFinished = true;
  res.emit("close");
  await new Promise((r) => setTimeout(r, 5));
};

describe("a limit on failures", () => {
  it("requests still in flight are not counted: 100 at once, all valid, nobody is refused afterwards", async () => {
    const limit = failureLimit("resetLink", (res) => res.statusCode === 400);
    const open = await Promise.all(
      Array.from({ length: 100 }, () => arrive(limit)),
    );
    expect(open.every((o) => !o.error)).toBe(true);
    for (const o of open) await finish(o.res, 200);
    expect((await arrive(limit)).error).toBeUndefined();
  });

  it("finished failures close the window at the limit, with Retry-After", async () => {
    const limit = failureLimit("resetLink", (res) => res.statusCode === 400);
    for (let i = 0; i < 60; i += 1)
      await finish((await arrive(limit)).res, 400);
    const refused = await arrive(limit);
    expect(refused.error?.statusCode).toBe(429);
    expect(Number(refused.res.headers["Retry-After"])).toBeGreaterThan(0);
  });

  it("a burst of wrong requests: no more than the limit plus the in-flight cap is answered, the rest get 503 BUSY with Retry-After", async () => {
    const limit = failureLimit(
      "resetLink",
      (res) => res.statusCode === 400,
      25,
    );
    const burst = await Promise.all(
      Array.from({ length: 100 }, () => arrive(limit)),
    );
    const let_in = burst.filter((b) => !b.error);
    expect(let_in).toHaveLength(25);
    expect(burst.filter((b) => b.error?.statusCode === 503)).toHaveLength(75);
    expect(burst.find((b) => b.error).error.retryAfterSeconds).toBeGreaterThan(
      0,
    );
    for (const b of let_in) await finish(b.res, 400);
    expect((await arrive(limit)).error).toBeUndefined(); // 25 failures: under the limit of 60
  });

  it("a client that disconnects before the answer counts as a failure, and frees its place", async () => {
    const limit = failureLimit("resetLink", () => false, 1);
    for (let i = 0; i < 60; i += 1) {
      const { res, error } = await arrive(limit);
      expect(error).toBeUndefined(); // the place was freed by the last disconnect
      res.emit("close"); // closed without finishing
      await new Promise((r) => setTimeout(r, 5));
    }
    expect((await arrive(limit)).error?.statusCode).toBe(429);
  });

  it("another address is not affected", async () => {
    const limit = failureLimit("resetLink", (res) => res.statusCode === 400);
    for (let i = 0; i < 60; i += 1)
      await finish((await arrive(limit, "10.2.2.2")).res, 400);
    expect((await arrive(limit, "10.2.2.2")).error?.statusCode).toBe(429);
    expect((await arrive(limit, "10.3.3.3")).error).toBeUndefined();
  });
});
