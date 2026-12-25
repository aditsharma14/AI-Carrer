import { describe, it, expect } from "vitest";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { failureLimit } = require("../src/middleware/authLimits");

// The counting rules of a limit on FAILURES, without a network (NODE_ENV=test uses the in-process counter).
const reply = () => {
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    destroyed: false,
    closed: false,
    socket: { destroyed: false },
    headers: {},
    set(k, v) {
      this.headers[k] = v;
    },
    end() {
      return this;
    },
  });
  return res;
};
// the request reaches the limit; resolves with what it did (let through, or an error), or 'dropped' when it did neither
const arrive = (limit, ip = "10.1.1.1", res = reply()) =>
  new Promise((resolve) => {
    limit({ ip }, res, (error) => resolve({ res, error }));
    setTimeout(() => resolve({ res, dropped: true }), 30);
  });
const answer = async (res, status) => {
  res.statusCode = status;
  res.end();
  await new Promise((r) => setTimeout(r, 5));
};
const leave = (res) => {
  res.destroyed = true;
  res.socket.destroyed = true;
  res.emit("close");
};
const bad = (res) => res.statusCode === 400;
const settleMs = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe("a limit on failures", () => {
  it("requests still in flight are not counted: 100 at once, all valid, nobody is refused afterwards", async () => {
    const limit = failureLimit("resetLink", bad);
    const open = await Promise.all(
      Array.from({ length: 100 }, () => arrive(limit)),
    );
    expect(open.every((o) => !o.error && !o.dropped)).toBe(true);
    for (const o of open) await answer(o.res, 200);
    const after = await arrive(limit);
    expect(after.error).toBeUndefined();
    await answer(after.res, 200);
    expect(limit.held()).toBe(0);
  });

  it("finished failures close the window at the limit, with Retry-After", async () => {
    const limit = failureLimit("resetLink", bad);
    for (let i = 0; i < 60; i += 1)
      await answer((await arrive(limit)).res, 400);
    const refused = await arrive(limit);
    expect(refused.error?.statusCode).toBe(429);
    expect(Number(refused.res.headers["Retry-After"])).toBeGreaterThan(0);
    await answer(refused.res, 429);
    expect(limit.held()).toBe(0);
  });

  it("a burst of wrong requests: no more than the in-flight cap is let in at once, the rest get 503 BUSY with Retry-After", async () => {
    const limit = failureLimit("resetLink", bad, 25);
    const burst = await Promise.all(
      Array.from({ length: 100 }, () => arrive(limit)),
    );
    const letIn = burst.filter((b) => !b.error);
    expect(letIn).toHaveLength(25);
    expect(burst.filter((b) => b.error?.statusCode === 503)).toHaveLength(75);
    expect(burst.find((b) => b.error).error.retryAfterSeconds).toBeGreaterThan(
      0,
    );
    for (const b of letIn) await answer(b.res, 400);
    expect(limit.held()).toBe(0);
    expect((await arrive(limit)).error).toBeUndefined(); // 25 failures: under the limit of 60
  });

  it("another address is not affected", async () => {
    const limit = failureLimit("resetLink", bad);
    for (let i = 0; i < 60; i += 1)
      await answer((await arrive(limit, "10.2.2.2")).res, 400);
    expect((await arrive(limit, "10.2.2.2")).error?.statusCode).toBe(429);
    expect((await arrive(limit, "10.3.3.3")).error).toBeUndefined();
  });

  describe("a client that leaves", () => {
    it("during the wait for the counter: the place is given back, no work is started, nothing is counted", async () => {
      // a counter that answers after 20 ms; the client leaves after 5
      const slow = {
        get: async () => (await settleMs(20), undefined),
        increment: async () => ({}),
      };
      const limit = failureLimit("resetLink", bad, 1, 1000, slow);
      const res = reply();
      const pending = arrive(limit, "10.4.4.4", res);
      expect(limit.held()).toBe(1);
      await settleMs(5);
      leave(res);
      const outcome = await pending;
      expect(outcome.dropped).toBe(true); // next() was never called for nobody
      expect(limit.held()).toBe(0);
      const again = await arrive(limit, "10.4.4.4");
      expect(again.error).toBeUndefined(); // the one place is free again
      await answer(again.res, 200);
    });

    it("already gone when the request arrives: dropped, place free", async () => {
      const limit = failureLimit("resetLink", bad, 1);
      const res = reply();
      leave(res);
      expect((await arrive(limit, "10.5.5.5", res)).dropped).toBe(true);
      expect(limit.held()).toBe(0);
    });

    it("after the work has started: the answer is still counted when the work ends (a wrong link is a wrong link)", async () => {
      const limit = failureLimit("resetLink", bad);
      for (let i = 0; i < 60; i += 1) {
        const { res } = await arrive(limit, "10.6.6.6");
        leave(res); // gone while the handler is still working
        expect(limit.held()).toBe(0); // the place is back at once
        await answer(res, 400); // the handler finishes its work for nobody
      }
      expect((await arrive(limit, "10.6.6.6")).error?.statusCode).toBe(429);
    });

    it("and never answered: counts nothing, holds nothing", async () => {
      const limit = failureLimit("resetLink", bad);
      for (let i = 0; i < 100; i += 1)
        leave((await arrive(limit, "10.7.7.7")).res);
      expect(limit.held()).toBe(0);
      expect((await arrive(limit, "10.7.7.7")).error).toBeUndefined();
    });

    it("gives the place back exactly once, whichever of answer and leaving comes first or comes twice", async () => {
      const limit = failureLimit("resetLink", bad, 2);
      const a = (await arrive(limit, "10.8.8.8")).res;
      const b = (await arrive(limit, "10.8.8.8")).res;
      leave(a);
      a.emit("close");
      await answer(a, 200);
      await answer(a, 200);
      expect(limit.held()).toBe(1); // b still holds its own place
      await answer(b, 200);
      expect(limit.held()).toBe(0);
    });
  });

  it("a 429 and a 503 given by the limit itself give their place back", async () => {
    const limit = failureLimit("resetLink", bad, 1);
    const first = await arrive(limit, "10.9.9.9");
    const second = await arrive(limit, "10.9.9.9");
    expect(second.error?.statusCode).toBe(503);
    await answer(second.res, 503);
    await answer(first.res, 400);
    expect(limit.held()).toBe(0);
  });

  it("the handler after it throws: the error answer gives the place back", async () => {
    const limit = failureLimit("resetLink", bad);
    const { res } = await arrive(limit, "10.10.10.10");
    await answer(res, 500); // what the error middleware writes
    expect(limit.held()).toBe(0);
  });

  describe("the counter (Redis) is slow or down", () => {
    const took = async (fn) => {
      const start = Date.now();
      const out = await fn();
      return { out, ms: Date.now() - start };
    };

    it("a counter that never answers: the request is let through after the wait, and the place is back after the answer", async () => {
      const stuck = {
        get: () => new Promise(() => {}),
        increment: () => new Promise(() => {}),
      };
      const limit = failureLimit("resetLink", bad, 5, 50, stuck);
      const { out, ms } = await took(
        () =>
          new Promise((resolve) => {
            const res = reply();
            limit({ ip: "10.11.11.11" }, res, (error) =>
              resolve({ res, error }),
            );
          }),
      );
      expect(out.error).toBeUndefined();
      expect(ms).toBeGreaterThanOrEqual(45);
      expect(limit.held()).toBe(1);
      await answer(out.res, 400); // counting this failure cannot hang the answer either
      expect(limit.held()).toBe(0);
    });

    it("a counter that fails: the request is let through at once, and the failure is not lost to a crash", async () => {
      const broken = {
        get: async () => {
          throw new Error("ECONNREFUSED");
        },
        increment: async () => {
          throw new Error("ECONNREFUSED");
        },
      };
      const limit = failureLimit("resetLink", bad, 5, 1000, broken);
      const { out, ms } = await took(() => arrive(limit, "10.12.12.12"));
      expect(out.error).toBeUndefined();
      expect(ms).toBeLessThan(500);
      await answer(out.res, 400);
      expect(limit.held()).toBe(0);
    });
  });
});
