// CAR-4: when real email is connected, sign-up must not tell a stranger which addresses already have an account. Real SMTP (Mailpit), real routes.
// With email OFF (the 'dev' and 'log' providers) the answer stays what it was: 201 with a session for a new address and 409 for a known one;
// test/integration/auth.test.js ("rejects a duplicate email with 409") covers that, so it is not repeated here.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createRequire } from "node:module";

const SMTP_PORT = process.env.MAILPIT_SMTP_PORT || "1125";
const API = `http://127.0.0.1:${process.env.MAILPIT_API_PORT || "8125"}/api/v1`;
process.env.EMAIL_PROVIDER = "smtp";
process.env.SMTP_URL = `smtp://127.0.0.1:${SMTP_PORT}`;

const require = createRequire(import.meta.url);
const { startHarness } = require("./support/harness");
const { createUser } = require("./support/factories");

const PASSWORD = "a-long-enough-password";
const body = (email) => ({
  name: "Ada Student",
  email,
  password: PASSWORD,
  organizationName: "My Space",
  role: "seeker",
});
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

describe("sign-up with real email: a known address is answered like a new one", () => {
  let harness;
  let queues;
  let QUEUE_NAMES;
  let run = 0;
  const unique = (p) => `${p}-${Date.now()}-${++run}@signup.test`;

  const queued = async (to) => {
    const jobs = await queues[QUEUE_NAMES.EMAIL].getJobs(
      ["waiting", "delayed", "prioritized", "paused", "active"],
      0,
      500,
    );
    return jobs.filter((j) => j.data.to === to).map((j) => j.data.subject);
  };

  beforeAll(async () => {
    harness = await startHarness();
    ({ queues, QUEUE_NAMES } = require("../../src/queue/queues"));
  });
  afterAll(async () => {
    await harness.stop();
  });
  beforeEach(async () => {
    await harness.reset();
    for (const queue of Object.values(queues))
      await queue.obliterate({ force: true });
    await fetch(`${API}/messages`, { method: "DELETE" });
    await require("../../src/config/redis").cacheConnection.flushdb();
  });
  const signup = (email, ip) =>
    harness.request("POST", "/auth/signup", {
      body: body(email),
      headers: { "x-forwarded-for": ip },
    });

  it("is configured for real SMTP in this file", () => {
    expect(require("../../src/config/env").email.provider).toBe("smtp");
  });

  it("a known address and a new address get the same status, the same body and no session", async () => {
    const known = await createUser(harness.mongoose, {
      email: unique("known"),
      emailVerified: true,
    });
    const fresh = await signup(unique("fresh"), "10.1.1.1");
    const again = await signup(known.email, "10.1.1.2");
    expect(again.status).toBe(fresh.status);
    expect(again.body).toEqual(fresh.body);
    expect(again.cookies).toEqual(fresh.cookies);
    expect(fresh.body.accessToken).toBeUndefined(); // nobody is signed in by typing an address
    expect(fresh.cookies).toEqual([]);
  });

  it("the owner of a known address is mailed, once an hour; the new person is mailed a link to confirm", async () => {
    const known = await createUser(harness.mongoose, {
      email: unique("known"),
      emailVerified: true,
    });
    const freshEmail = unique("fresh");
    await signup(freshEmail, "10.1.2.1");
    await signup(known.email, "10.1.2.2");
    await signup(known.email, "10.1.2.3");
    expect(await queued(freshEmail)).toEqual(["Confirm your email address"]);
    const toOwner = await queued(known.email);
    expect(toOwner).toHaveLength(1);
    expect(toOwner[0]).toMatch(/already have an account/i);
  });

  it("a known address does not create anything: still one account, the owner can still sign in with the OLD password", async () => {
    const known = await createUser(harness.mongoose, {
      email: unique("known"),
      emailVerified: true,
    });
    await signup(known.email, "10.1.3.1");
    expect(
      await harness.mongoose.connection
        .collection("users")
        .countDocuments({ email: known.email.toLowerCase() }),
    ).toBe(1);
    const res = await harness.request("POST", "/auth/login", {
      body: { email: known.email, password: known.password },
      headers: { "x-forwarded-for": "10.1.3.2" },
    });
    expect(res.status).toBe(200);
  });

  it("a new address becomes an account that cannot sign in with the typed password until its owner confirms (unconfirmedSignIn.test.js)", async () => {
    const email = unique("fresh");
    await signup(email, "10.1.4.1");
    const res = await harness.request("POST", "/auth/login", {
      body: { email, password: PASSWORD },
      headers: { "x-forwarded-for": "10.1.4.2" },
    });
    expect(res.status).toBe(401);
  });

  it("takes about as long for a known address as for a new one", async () => {
    const times = { fresh: [], known: [] };
    for (let i = 0; i < 9; i += 1) {
      const known = await createUser(harness.mongoose, {
        email: unique("known"),
      });
      for (const [kind, email] of [
        ["fresh", unique("fresh")],
        ["known", known.email],
      ]) {
        const start = performance.now();
        await signup(email, `10.2.${i}.${kind === "fresh" ? 1 : 2}`);
        times[kind].push(performance.now() - start);
      }
    }
    const [f, k] = [median(times.fresh), median(times.known)];
    console.log(
      "[signup-timing] median ms: new",
      Math.round(f),
      "known",
      Math.round(k),
      "difference",
      Math.round(Math.abs(f - k)),
    );
    // the password hash (about 125 ms) is most of both; what is left must not tell them apart
    expect(Math.abs(f - k)).toBeLessThan(0.2 * Math.max(f, k));
  }, 120_000);

  it("two sign-ups for one NEW address at the same moment both get the same 202 (the second used to get a 409 that showed the address had an account)", async () => {
    let bothSame = 0;
    for (let round = 0; round < 8; round += 1) {
      const email = unique("race");
      const answers = await Promise.all([signup(email, `10.5.${round}.1`), signup(email, `10.5.${round}.2`)]);
      expect(answers.map((a) => a.status)).toEqual([202, 202]);
      expect(answers[1].body).toEqual(answers[0].body);
      expect(
        await harness.mongoose.connection.collection("users").countDocuments({ email: email.toLowerCase() }),
      ).toBe(1);
      bothSame += 1;
    }
    expect(bothSame).toBe(8);
  });
});
