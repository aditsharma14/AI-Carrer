import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import crypto from "node:crypto";
import { retryWhenBusy } from "../../../frontend/src/shared/api/busyRetry.js";

// What 100 honest people on ONE address experience on every public route, at the default limits, on the real routes and real Redis:
// once one after another and once all at the same moment (a class, a lecture hall). All at once, a 'busy' answer (503: the password hash
// line is full) is answered the way the browser does (frontend/src/shared/api/busyRetry.js); in the end every request must have the
// expected answer: a 429 or any other refusal is a failure.
// The scenarios are named by backend/public-route-limits.json: a row with no scenario here fails, and a scenario with no row fails.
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
const { createUser, createUserWithOrg } = require("./support/factories");
const table = require("../../public-route-limits.json");

const PEOPLE = 100;
const run = crypto.randomUUID().slice(0, 8);
let ADDRESS = "";
let parallel = false;
const newAddress = () =>
  `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}`;
const NEW_PASSWORD = "A-brand-new-password-9!";

// Nothing here depends on the AI service, so it runs in the first pass of CI only (the passes with the AI service flags on repeat the same suite;
// three copies of a test that takes minutes would push the job past its time limit).
const describeOnce = describe.skipIf(Boolean(process.env.AI_SERVICE_URL));

describeOnce(
  `${PEOPLE} honest people on one address, on every public route`,
  () => {
    let harness;
    let tokens;
    let env;
    const ctx = { people: [], cookies: [] };
    beforeAll(async () => {
      harness = await startHarness();
      tokens = require("../../src/modules/identity/accountToken.service");
      env = require("../../src/config/env");
      await harness.reset();
      env.demo.password = "integration-demo-pass-1";
    }, 120_000);
    // a new address, new people and no sessions for each way of arriving
    async function arrive(/** @type {boolean} */ together) {
      parallel = together;
      env.demo.enabled = false; // the demo scenarios of the earlier pass turned it on, and a demo closes sign-ups
      ADDRESS = newAddress();
      ctx.people = [];
      ctx.cookies = [];
      for (let i = 0; i < PEOPLE; i += 1)
        ctx.people.push(
          await createUser(harness.mongoose, {
            email: `p${i}-${run}-${together ? "a" : "o"}@example.test`,
          }),
        );
    }
    afterAll(async () => {
      env.demo.enabled = false;
      env.demo.password = "";
      await harness.stop();
    });

    const send = (path, body) =>
      harness.request("POST", path, {
        body,
        headers: {
          "x-forwarded-for": ADDRESS,
          "x-requested-with": "XMLHttpRequest",
          ...(post.cookie ? { cookie: post.cookie } : {}),
        },
      });
    // The three routes that hash a password answer "busy" (503) when the line is full; the browser's own code (busyRetry.js) sends the same request again.
    const HASHES = ["/auth/signup", "/auth/login", "/auth/reset-password"];
    const post = (path, body) =>
      parallel && HASHES.includes(path)
        ? retryWhenBusy(async () => {
            const res = await send(path, body);
            if (res.status === 503)
              throw Object.assign(new Error("busy"), {
                code: res.body?.code,
                retryAfterSeconds:
                  Number(res.headers.get("retry-after")) || undefined,
              });
            return res;
          })
        : send(path, body);
    // every item, one after another or all at once; the answers in the order of the items
    const each = async (items, fn) => {
      if (parallel) return Promise.all(items.map((item, i) => fn(item, i)));
      const out = [];
      for (let i = 0; i < items.length; i += 1) out.push(await fn(items[i], i));
      return out;
    };
    const statusesOf = async (items, fn) =>
      (await each(items, fn)).map((r) => r.status);
    const allBe = (statuses, expected) =>
      expect(
        statuses.filter((s) => s !== expected && !(parallel && s === 503)),
      ).toEqual([]);

    const scenarios = {
      signup: async () =>
        allBe(
          await statusesOf(Array.from({ length: PEOPLE }), () =>
            post("/auth/signup", {
              name: "Student",
              email: `s${seq()}-${run}@example.test`,
              password: "a-long-enough-password",
              organizationName: `Class ${seq()}`,
              role: "seeker",
            }),
          ),
          201,
        ),
      login: async () => {
        const answers = await each(ctx.people, (p) =>
          post("/auth/login", { email: p.email, password: p.password }),
        );
        allBe(
          answers.map((r) => r.status),
          200,
        );
        ctx.cookies = answers.map(
          (r) => /refreshToken=([^;]+)/.exec(r.cookies.join(";"))?.[1],
        );
      },
      refresh: async () => {
        const statuses = [];
        for (let round = 0; round < 3; round += 1) {
          const answers = await each(ctx.cookies, (cookie) =>
            harness.request("POST", "/auth/refresh", {
              body: {},
              headers: {
                "x-forwarded-for": ADDRESS,
                "x-requested-with": "XMLHttpRequest",
                cookie: `refreshToken=${cookie}`,
              },
            }),
          );
          answers.forEach((res, i) => {
            statuses.push(res.status);
            ctx.cookies[i] =
              /refreshToken=([^;]+)/.exec(res.cookies.join(";"))?.[1] ||
              ctx.cookies[i];
          });
        }
        allBe(statuses, 200);
      },
      forgot: async () =>
        allBe(
          await statusesOf(ctx.people, (p) =>
            post("/auth/forgot-password", { email: p.email }),
          ),
          202,
        ),
      reset: async () => {
        allBe(
          await statusesOf(ctx.people, async (p) =>
            post("/auth/reset-password", {
              token: await tokens.issue({
                userId: p.id,
                purpose: "reset_password",
                credentialVersion: 0,
              }),
              password: NEW_PASSWORD,
            }),
          ),
          200,
        );
        // and each can sign in at once from the same address
        allBe(
          await statusesOf(ctx.people.slice(0, 5), (p) =>
            post("/auth/login", { email: p.email, password: NEW_PASSWORD }),
          ),
          200,
        );
      },
      verify: async () => {
        allBe(
          await statusesOf(ctx.people, async (p) =>
            post("/auth/verify-email", {
              token: await tokens.issue({
                userId: p.id,
                purpose: "verify_email",
                email: p.email,
              }),
            }),
          ),
          200,
        );
      },
      confirmEmail: async () => {
        allBe(
          await statusesOf(ctx.people, async (p) => {
            const row = await harness.mongoose.connection
              .collection("users")
              .findOne({ _id: p.id });
            const credentialVersion =
              require("../../src/modules/identity/credentials").versionOf(row); // earlier scenarios reset the passwords
            return post("/auth/confirm-email-change", {
              token: await tokens.issue({
                userId: p.id,
                purpose: "change_email",
                email: `new-${p.email}`,
                credentialVersion,
              }),
            });
          }),
          200,
        );
      },
      invitation: async () => {
        const { organization, user } = await createUserWithOrg(
          harness.mongoose,
          { role: "org_admin" },
        ).then((r) => ({ organization: r.organization, user: r.user }));
        const invites = harness.mongoose.model("OrgInvite").collection;
        const links = [];
        for (let i = 0; i < PEOPLE; i += 1) {
          const secret = crypto.randomBytes(32).toString("base64url");
          const now = new Date();
          const { insertedId } = await invites.insertOne({
            orgId: organization.id,
            email: `invited${i}-${run}-${parallel}@example.test`,
            role: "recruiter",
            invitedBy: user.id,
            status: "pending",
            tokenHash: crypto.createHash("sha256").update(secret).digest("hex"),
            expiresAt: new Date(Date.now() + 86400000),
            createdAt: now,
            updatedAt: now,
          });
          links.push(`${insertedId}.${secret}`);
        }
        allBe(
          await statusesOf(links, (inviteToken) =>
            post("/auth/invitation", { inviteToken }),
          ),
          200,
        );
      },
      demoAccounts: async () => {
        env.demo.enabled = true;
        allBe(
          await statusesOf(Array.from({ length: PEOPLE }), () =>
            harness.request("GET", "/demo/accounts", {
              headers: { "x-forwarded-for": ADDRESS },
            }),
          ),
          200,
        );
      },
      demoLogin: async () => {
        env.demo.enabled = true;
        await require("../../src/modules/demo/demo.service").seed();
        allBe(
          await statusesOf(Array.from({ length: PEOPLE }), () =>
            post("/demo/login", { account: "seeker" }),
          ),
          200,
        );
      },
    };
    let counter = 0;
    const seq = () => ++counter;

    it("the table and the scenarios name the same routes", () => {
      expect(Object.keys(scenarios).sort()).toEqual(
        table.routes.map((r) => r.honest).sort(),
      );
    });

    // in the table's order: refresh needs the sessions the login scenario made, and reset ends them
    for (const together of [false, true]) {
      describe(
        together ? "all at the same moment" : "one after another",
        () => {
          beforeAll(() => arrive(together), 120_000);
          for (const row of table.routes) {
            it(`${row.route}: ${row.experience.split(":")[0]}`, async () => {
              await scenarios[row.honest]();
            }, 240_000);
          }
        },
      );
    }
  },
);
