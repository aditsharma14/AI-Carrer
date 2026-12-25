import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import http from "node:http";
import crypto from "node:crypto";

// Clients that LEAVE: real sockets destroyed 0, 2, 5 and 10 ms after the request was sent, at the default limits, real routes, real Redis.
// A place in the in-flight cap, or a count of the sign-in guard, that is only given back when the answer is delivered is never given back
// to a client that has gone. After the crowd has left, a correct password and a valid link from the same address must work (unless the
// failure limit was really reached), and nothing may be held.
process.env.RATE_LIMIT_STORE = "redis";
process.env.TRUST_PROXY = "1";
for (const name of [
  "AUTH",
  "LOGIN",
  "SIGNUP",
  "SIGNUP_FAILED",
  "MALFORMED",
  "FORGOT",
  "LINK",
  "DEMO",
  "REFRESH",
  "REFRESH_IP",
  "ACCOUNT",
  "ACCOUNT_IP",
  "IP",
]) {
  process.env[`RATE_LIMIT_${name}_MAX`] = "";
}

const require = createRequire(import.meta.url);
const { startHarness } = require("./support/harness");
const { createUser } = require("./support/factories");

const run = crypto.randomUUID().slice(0, 8);
let seq = 0;
const address = () =>
  `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(++seq % 250) + 1}`;
const DELAYS = [0, 2, 5, 10];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce("clients that leave before the answer", () => {
  let harness;
  let tokens;
  let limits;
  let guard;
  beforeAll(async () => {
    harness = await startHarness();
    tokens = require("../../src/modules/identity/accountToken.service");
    limits = require("../../src/middleware/authLimits");
    guard = require("../../src/modules/identity/signInGuard");
    await harness.reset();
  }, 120_000);
  afterAll(async () => {
    await harness.stop();
  });

  // sends the whole request, then destroys the socket after `after` ms: the server never gets to write the answer to anybody
  const leave = (path, ip, body, after) =>
    new Promise((resolve) => {
      const url = new URL(harness.baseUrl + path);
      const req = http.request({
        host: url.hostname,
        port: url.port,
        path: url.pathname,
        method: "POST",
        agent: false,
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
      });
      req.on("error", () => {});
      req.on("close", () => resolve());
      req.on('finish', () => setTimeout(() => req.destroy(), after)); // the whole request has left this side: only then does the clock start
      req.end(JSON.stringify(body));
    });
  const post = (path, ip, body) =>
    harness.request("POST", path, { body, headers: { "x-forwarded-for": ip } });
  const nothingHeld = async () => {
    for (let i = 0; i < 100 && limits.inFlightNow() > 0; i += 1)
      await sleep(100);
    return limits.inFlightNow();
  };

  it("400 wrong logins that hang up: nothing is held, and a correct password from that address still works", async () => {
    const ip = address();
    const user = await createUser(harness.mongoose, {
      email: `gone-${run}-${++seq}@example.test`,
    });
    await Promise.all(
      Array.from({ length: 400 }, (_, i) =>
        leave(
          "/auth/login",
          ip,
          {
            email: `nobody${i}-${run}@example.test`,
            password: "wrong-password-1",
          },
          DELAYS[i % 4],
        ),
      ),
    );
    expect(await nothingHeld()).toBe(0);
    await sleep(500);
    const res = await post("/auth/login", ip, {
      email: user.email,
      password: user.password,
    });
    expect([res.status, res.body?.code]).toEqual([200, undefined]);
  }, 120_000);

  it("400 wrong verify links that hang up: nothing is held; a valid link works unless the limit was really reached", async () => {
    const ip = address();
    const user = await createUser(harness.mongoose, {
      email: `gone-${run}-${++seq}@example.test`,
    });
    const wrong = () => ({
      token: `${"a".repeat(24)}.${crypto.randomBytes(16).toString("hex")}`,
    });
    await Promise.all(
      Array.from({ length: 400 }, (_, i) =>
        leave("/auth/verify-email", ip, wrong(), DELAYS[i % 4]),
      ),
    );
    expect(await nothingHeld()).toBe(0);
    await sleep(500);
    const valid = await post("/auth/verify-email", ip, {
      token: await tokens.issue({
        userId: user.id,
        purpose: "verify_email",
        email: user.email,
      }),
    });
    if (valid.status === 429) {
      const counted = Number(
        await require("../../src/config/redis").cacheConnection.get(
          `rl:verifyLink:${ip}`,
        ),
      );
      expect(counted).toBeGreaterThanOrEqual(60); // refused only because the limit was really reached
    } else expect(valid.status).toBe(200);
  }, 120_000);

  it("a correct password whose client hangs up is not counted as a wrong one", async () => {
    const ip = address();
    const user = await createUser(harness.mongoose, {
      email: `gone-${run}-${++seq}@example.test`,
    });
    for (let i = 0; i < 12; i += 1)
      await leave(
        "/auth/login",
        ip,
        { email: user.email, password: user.password },
        DELAYS[i % 4] + 3,
      );
    await sleep(1500);
    expect(await nothingHeld()).toBe(0);
    const keys = guard.keysFor(user.email, ip);
    const redis = require("../../src/config/redis").cacheConnection;
    const counts = await Promise.all(keys.map((k) => redis.get(k)));
    expect(counts.map((c) => Number(c || 0)).filter((c) => c >= 5)).toEqual([]); // 12 correct tries are not 12 wrong ones
    const res = await post("/auth/login", ip, {
      email: user.email,
      password: user.password,
    });
    expect(res.status).toBe(200);
  }, 120_000);
});
