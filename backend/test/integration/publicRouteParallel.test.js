import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import crypto from "node:crypto";

// 100 people ARRIVING TOGETHER on one address, at the DEFAULT limits, on the real routes and real Redis.
// A limit that counts failures must not count requests that are still being answered: until they finish nobody knows if they fail.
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
const NEW_PASSWORD = "A-brand-new-password-9!";
const count = (statuses, code) => statuses.filter((s) => s === code).length;

const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce("100 people at once on one address", () => {
  let harness;
  let tokens;
  beforeAll(async () => {
    harness = await startHarness();
    tokens = require("../../src/modules/identity/accountToken.service");
    await harness.reset();
  }, 120_000);
  afterAll(async () => {
    await harness.stop();
  });

  const post = (path, ip, body) =>
    harness.request("POST", path, { body, headers: { "x-forwarded-for": ip } });
  const people = async (n) => {
    const out = [];
    for (let i = 0; i < n; i += 1)
      out.push(
        await createUser(harness.mongoose, {
          email: `par${i}-${run}-${++seq}@example.test`,
        }),
      );
    return out;
  };

  it("100 valid verify links at once: nobody is refused for the window", async () => {
    const ip = address();
    const all = await people(100);
    const tokenOf = (p) =>
      tokens.issue({ userId: p.id, purpose: "verify_email", email: p.email });
    const statuses = (
      await Promise.all(
        all.map(async (p) =>
          post("/auth/verify-email", ip, { token: await tokenOf(p) }),
        ),
      )
    ).map((r) => r.status);
    expect(count(statuses, 429)).toBe(0);
  }, 120_000);

  it("100 valid password resets at once: nobody is refused for the window", async () => {
    const ip = address();
    const all = await people(100);
    const statuses = (
      await Promise.all(
        all.map(async (p) =>
          post("/auth/reset-password", ip, {
            token: await tokens.issue({
              userId: p.id,
              purpose: "reset_password",
              credentialVersion: 0,
            }),
            password: NEW_PASSWORD,
          }),
        ),
      )
    ).map((r) => r.status);
    expect(count(statuses, 429)).toBe(0);
  }, 120_000);

  it("100 sign-ups at once: nobody is refused for the window", async () => {
    const ip = address();
    const statuses = (
      await Promise.all(
        Array.from({ length: 100 }, (_, i) =>
          post("/auth/signup", ip, {
            name: "Student",
            email: `su${i}-${run}-${++seq}@example.test`,
            password: "a-long-enough-password",
            organizationName: `Class ${run}-${seq}`,
            role: "seeker",
          }),
        ),
      )
    ).map((r) => r.status);
    expect(count(statuses, 429)).toBe(0);
  }, 120_000);

  it("140 correct sign-ins at once from one address: nobody is refused for the window", async () => {
    const ip = address();
    const all = await people(100);
    const attempts = Array.from({ length: 140 }, (_, i) => all[i % 100]);
    const statuses = (
      await Promise.all(
        attempts.map((p) =>
          post("/auth/login", ip, { email: p.email, password: p.password }),
        ),
      )
    ).map((r) => r.status);
    expect(count(statuses, 429)).toBe(0);
  }, 120_000);

  it("a parallel burst of WRONG verify links is still held: the window closes, and at most limit + in-flight cap get an answer", async () => {
    const ip = address();
    const bad = () =>
      post("/auth/verify-email", ip, {
        token: `${"a".repeat(24)}.${crypto.randomBytes(16).toString("hex")}`,
      });
    const first = (await Promise.all(Array.from({ length: 300 }, bad))).map(
      (r) => r.status,
    );
    expect(count(first, 400)).toBeLessThanOrEqual(60 + 200); // the limit (60) + requests in flight when it was reached (cap 200); evidence: docs/PUBLIC-ROUTE-LIMITS.md
    expect((await bad()).status).toBe(429); // the failures that finished have closed the window
  }, 120_000);
});
