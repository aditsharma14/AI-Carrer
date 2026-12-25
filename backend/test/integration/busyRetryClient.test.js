import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import { retryWhenBusy } from "../../../frontend/src/shared/api/busyRetry.js";

// The browser's own retry code (frontend/src/shared/api/busyRetry.js) against the real API, real hash line and real Redis, at default limits:
// 100 people sign up on one address, all at once and 30 at a time. Every one must get in; the time the last one waited is printed.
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

const run = crypto.randomUUID().slice(0, 8);
let seq = 0;
const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce("100 people sign up while the hash line is full", () => {
  let harness;
  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
  }, 120_000);
  afterAll(async () => {
    await harness.stop();
  });

  // What axios and toApiError give the page: a thrown error with code and retryAfterSeconds.

  for (const [name, concurrency] of [
    ["all at once", 100],
    ["30 at a time", 30],
  ]) {
    it(`${name}: all 100 get in`, async () => {
      const ip = `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;
      const tally = { sent: 0 };
      const started = Date.now();
      const waits = [];
      let next = 0;
      const worker = async () => {
        while (next < 100) {
          next += 1;
          const begun = Date.now();
          // one email per person: retries send the SAME request function again, a new person is a new function
          const send = (() => {
            const n = ++seq;
            return async () => {
              tally.sent += 1;
              const res = await harness.request("POST", "/auth/signup", {
                body: {
                  name: "Student",
                  email: `busy${n}-${run}@example.test`,
                  password: "a-long-enough-password",
                  organizationName: `Class ${run}-${n}`,
                  role: "seeker",
                },
                headers: { "x-forwarded-for": ip },
              });
              if (res.status === 503)
                throw Object.assign(new Error("busy"), {
                  code: res.body?.code,
                  retryAfterSeconds:
                    Number(res.headers.get("retry-after")) || undefined,
                });
              return res;
            };
          })();
          const res = await retryWhenBusy(send);
          waits.push({ status: res.status, ms: Date.now() - begun });
        }
      };
      await Promise.all(Array.from({ length: concurrency }, worker));
      const total = Date.now() - started;
      const slowest = Math.max(...waits.map((w) => w.ms));
      console.log(
        `[busy-retry] ${name}: 100 people, ${tally.sent} requests sent, last one in after ${total} ms, slowest person ${slowest} ms`,
      );
      expect(waits.map((w) => w.status).filter((s) => s !== 201)).toEqual([]);
    }, 300_000);
  }
});
