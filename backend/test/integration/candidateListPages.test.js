import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { startHarness } = require("./support/harness");
const { createUserWithOrg, insertRaw } = require("./support/factories");
const { login } = require("./support/session");

// CAR-3: GET /jobs/:jobId/candidates answered with EVERY applicant, and read each applicant's user with a query of its own (N+1). It is a page now,
// with the users of the page read in one query: the number of database operations does not depend on how many applicants there are or on the page size.
const PASSWORD = "correct-horse-battery";
const RANKED = 120;
const UNRANKED = 15;

describe("GET /jobs/:jobId/candidates is a page, and costs the same whatever the page", () => {
  let harness;
  let recruiter;
  let jobId;
  let orgIdOf;
  let recruiterId;
  const operations = [];

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const m = harness.mongoose;
    const admin = await createUserWithOrg(m, {
      role: "org_admin",
      password: PASSWORD,
      name: "Recruiter",
    });
    recruiter = await login(harness, admin);
    const job = await recruiter.request("POST", "/jobs", {
      body: {
        title: "Data Engineer",
        description: "Build Python and SQL pipelines for analytics.",
        requiredSkills: ["Python"],
        status: "open",
      },
    });
    jobId = job.body.id;
    const orgId = admin.organization.id;
    orgIdOf = orgId;
    recruiterId = admin.user.id;
    const resumeId = new m.Types.ObjectId();
    for (let i = 0; i < RANKED + UNRANKED; i += 1) {
      const user = await insertRaw(m, "User", {
        name: `Candidate ${String(i).padStart(3, "0")}`,
        email: `cand${i}-${Date.now()}@example.test`,
        passwordHash: "x",
      });
      const application = await insertRaw(m, "Application", {
        orgId,
        jobId: new m.Types.ObjectId(jobId),
        candidateUserId: user._id,
        candidateOrgId: new m.Types.ObjectId(),
        resumeId,
        status: "applied",
        statusHistory: [],
      });
      if (i < RANKED)
        await insertRaw(m, "MatchResult", {
          orgId,
          jobId: new m.Types.ObjectId(jobId),
          applicationId: application._id,
          candidateUserId: user._id,
          score: 100 - (i % 60),
          matchedSkills: ["python"],
          gapSkills: [],
          rank: null,
        });
    }
    m.set("debug", (collection, method) =>
      operations.push(`${collection}.${method}`),
    );
  }, 120_000);
  afterAll(async () => {
    harness.mongoose.set("debug", false);
    await harness.stop();
  });

  const page = (query = "") =>
    recruiter.request("GET", `/jobs/${jobId}/candidates${query}`);
  // The page size belongs to the server (50, like every list: no limit parameter); the tests ask the service for other sizes.
  const service = () => require("../../src/modules/matching/matching.service");
  const asked = () => [orgIdOf, jobId, recruiterId];
  async function all(limit) {
    const rows = [];
    let cursor = null;
    for (let guard = 0; guard < 200; guard += 1) {
      const res = await service().listCandidates(...asked(), { cursor, limit });
      rows.push(...res.items);
      cursor = res.nextCursor;
      if (!cursor) return rows;
    }
    throw new Error("the pages never ended");
  }

  it("the first page over HTTP is a page: at most 50, with a cursor for the rest; the next page continues it", async () => {
    const res = await page();
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(50);
    expect(res.body.nextCursor).toBeTruthy();
    const second = await page(
      `?cursor=${encodeURIComponent(res.body.nextCursor)}`,
    );
    expect(second.body.items).toHaveLength(50);
    expect(second.body.items[0].rank).toBe(51);
    const third = await page(
      `?cursor=${encodeURIComponent(second.body.nextCursor)}`,
    );
    expect(third.body.items).toHaveLength(RANKED + UNRANKED - 100); // 35: the last 20 ranked, then the 15 nobody has scored
    expect(third.body.nextCursor).toBeNull();
  });

  it("the pages together are the whole list once: ranked by score first, with ranks 1..n, then the applicants nobody has scored", async () => {
    for (const limit of [7, 30, 50, 100, 120, 135, 500]) {
      const rows = await all(limit);
      expect(rows).toHaveLength(RANKED + UNRANKED);
      expect(new Set(rows.map((r) => r.applicationId)).size).toBe(
        RANKED + UNRANKED,
      ); // none twice, none missing
      const ranked = rows.slice(0, RANKED);
      expect(ranked.every((r) => r.ranked === true)).toBe(true);
      expect(ranked.map((r) => r.rank)).toEqual(
        Array.from({ length: RANKED }, (_, i) => i + 1),
      );
      expect(ranked.map((r) => r.rawScore)).toEqual(
        [...ranked.map((r) => r.rawScore)].sort((a, b) => b - a),
      );
      expect(
        rows
          .slice(RANKED)
          .every((r) => r.ranked === false && r.name.startsWith("Candidate")),
      ).toBe(true);
    }
  });

  it("the number of database operations does not grow with the page", async () => {
    const counts = {};
    for (const limit of [1, 5, 50, 100]) {
      operations.length = 0;
      const res = await service().listCandidates(...asked(), { limit });
      expect(res.items).toHaveLength(limit);
      counts[limit] = operations.length;
    }
    console.log(
      "[candidate-list] database operations per page:",
      JSON.stringify(counts),
    );
    // a page of 100 costs what a page of 1 costs
    expect(new Set(Object.values(counts)).size).toBe(1);
    expect(Object.values(counts)[0]).toBeLessThanOrEqual(12);
  });

  it("refuses a cursor that is not one of ours", async () => {
    expect((await page("?cursor=not-a-cursor")).status).toBe(400);
    expect(
      (
        await page(
          `?cursor=${Buffer.from(JSON.stringify({ p: "r", score: "x" })).toString("base64url")}`,
        )
      ).status,
    ).toBe(400);
  });

  it("says how many applicants are NOT ranked in all, on every page, not only on the page it is looking at", async () => {
    const first = await page();
    expect(first.body.unrankedTotal).toBe(UNRANKED); // none of the 15 is on this page of 50 ranked rows
    expect(first.body.items.every((r) => r.ranked)).toBe(true);
    const last = await service().listCandidates(...asked(), { limit: 500 });
    expect(last.unrankedTotal).toBe(UNRANKED);
  });

  it("when matching runs between two pages, the next page says the ranking changed instead of skipping or repeating people", async () => {
    const m = harness.mongoose;
    const first = await page();
    expect(first.status).toBe(200);
    // matching runs again: one candidate's score changes, as it does when a resume or the job text changes
    await m.connection.collection("matchresults").updateOne(
      { jobId: new m.Types.ObjectId(jobId), rank: null },
      { $set: { score: 5, updatedAt: new Date() } },
    );
    const second = await page("?cursor=" + encodeURIComponent(first.body.nextCursor));
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("RANKING_CHANGED");
    // starting again from the top works, and the pages together are the whole list once
    const rows = await all(30);
    expect(new Set(rows.map((r) => r.applicationId)).size).toBe(RANKED + UNRANKED);
  });
});
