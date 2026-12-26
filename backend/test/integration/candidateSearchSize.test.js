import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { performance, monitorEventLoopDelay } from "node:perf_hooks";

// CAR-2: what a candidate search costs the server as the number of applicants grows. Real MongoDB and Redis, realistic resumes (about 2 KB of
// text each, embedded with the stub provider so the vector leg runs), a recruiter's search over HTTP. The delay of OTHER requests is the longest
// time the event loop was blocked (a request that arrives while it is blocked waits for the rest of it). The numbers are printed (and recorded in ADR 0046); what is ASSERTED is the rule the screen relies on: how many were searched,
// and whether older applicants were left out.
const require = createRequire(import.meta.url);
const { startHarness } = require("./support/harness");
const { createUserWithOrg, insertRaw } = require("./support/factories");
const { login } = require("./support/session");

const PASSWORD = "correct-horse-battery";
const SIZES = [100, 1000, 2000];
const SKILLS = [
  "Python",
  "SQL",
  "Airflow",
  "Docker",
  "Kubernetes",
  "React",
  "Node.js",
  "MongoDB",
  "Go",
  "Terraform",
  "Spark",
  "Kafka",
];
const pick = (i, n) =>
  Array.from({ length: n }, (_, k) => SKILLS[(i * 7 + k * 3) % SKILLS.length]);
const resumeFor = (i) => ({
  summary: `Engineer number ${i} with ${3 + (i % 9)} years building ${pick(i, 2).join(" and ")} systems for retail and logistics teams.`,
  skills: pick(i, 6),
  experience: Array.from({ length: 4 }, (_, k) => ({
    title: [
      "Senior Engineer",
      "Engineer",
      "Data Engineer",
      "Platform Engineer",
    ][(i + k) % 4],
    company: `Company ${(i * 3 + k) % 50}`,
    startDate: `${2012 + k * 3}-0${1 + (k % 9)}`,
    endDate: `${2015 + k * 3}-0${1 + (k % 9)}`,
    description: `Built and ran ${pick(i + k, 3).join(", ")} pipelines; cut the nightly load from ${6 + k} h to ${90 - k * 10} min; mentored ${2 + k} engineers and wrote the on-call runbook for the ${pick(i + k, 1)[0]} stack. Reviewed designs, owned the migration plan and reported the cost each quarter.`,
  })),
  education: [
    {
      school: "University of Leeds",
      degree: "BSc Computer Science",
      year: "2012",
    },
  ],
});

describe("a candidate search as the number of applicants grows", () => {
  let harness;
  let recruiter;
  let orgId;
  let seeded = 0;
  const results = [];

  async function seedUpTo(total) {
    const m = harness.mongoose;
    const { embedOwner } = require("../../src/modules/retrieval/embedOwner");
    const { chunkResumeVersion } = require("../../src/ai/rag/chunking");
    for (; seeded < total; seeded += 1) {
      const i = seeded;
      const user = await insertRaw(m, "User", {
        name: `Candidate ${i}`,
        email: `size${i}-${Date.now()}@example.test`,
        passwordHash: "x",
      });
      const own = new m.Types.ObjectId();
      const resumeId = new m.Types.ObjectId();
      const version = await insertRaw(m, "ResumeVersion", {
        orgId: own,
        resumeId,
        rawText: null,
        structuredData: resumeFor(i),
        security: { suspicious: false },
      });
      await insertRaw(m, "Resume", {
        _id: resumeId,
        orgId: own,
        userId: user._id,
        title: `CV ${i}`,
        source: "manual",
        status: "parsed",
        currentVersionId: version._id,
      });
      await insertRaw(m, "Application", {
        orgId,
        jobId: new m.Types.ObjectId(),
        candidateUserId: user._id,
        candidateOrgId: own,
        resumeId,
        status: "applied",
        statusHistory: [],
        createdAt: new Date(Date.now() - (total - i) * 1000),
      });
      await embedOwner({
        orgId: own,
        ownerType: "resumeVersion",
        ownerId: version._id,
        chunks: chunkResumeVersion(version, { names: [`Candidate ${i}`] }),
      });
    }
  }

  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const admin = await createUserWithOrg(harness.mongoose, {
      role: "org_admin",
      password: PASSWORD,
      name: "Recruiter",
    });
    orgId = admin.organization.id;
    recruiter = await login(harness, admin);
  }, 120_000);
  afterAll(async () => {
    console.log("[candidate-search-size]", JSON.stringify(results));
    await harness.stop();
  });

  for (const size of SIZES) {
    it(`${size} applicants: time, memory and the delay of other requests`, async () => {
      await seedUpTo(size);
      const runs = [];
      for (let run = 0; run < 3; run += 1) {
        global.gc?.();
        const base = process.memoryUsage();
        const loop = monitorEventLoopDelay({ resolution: 5 });
        loop.enable();
        let peakHeap = 0;
        let peakRss = 0;
        const sampler = setInterval(() => {
          const usage = process.memoryUsage();
          peakHeap = Math.max(peakHeap, usage.heapUsed);
          peakRss = Math.max(peakRss, usage.rss);
        }, 5);
        const started = performance.now();
        const res = await recruiter.request(
          "GET",
          `/candidates/search?q=${encodeURIComponent("python data engineer airflow")}`,
        );
        const ms = performance.now() - started;
        clearInterval(sampler);
        loop.disable();
        expect(res.status).toBe(200);
        runs.push({
          searchMs: Math.round(ms),
          heapPeakMB: Math.round((peakHeap - base.heapUsed) / 1048576),
          rssPeakMB: Math.round((peakRss - base.rss) / 1048576),
          loopMaxMs: Math.round(loop.max / 1e6),
          loopP99Ms: Math.round(loop.percentile(99) / 1e6),
          searched: res.body.searched,
          olderLeftOut: res.body.olderLeftOut,
        });
      }
      runs.sort((a, b) => a.searchMs - b.searchMs);
      const median = runs[1];
      results.push({
        applicants: size,
        ...median,
        runs: runs.map((r) => r.searchMs),
      });
      // the rule the screen relies on: at most the newest 500 are searched, and the response says how many older ones were left out
      expect(median.searched).toBe(Math.min(size, 500));
      expect(median.olderLeftOut).toBe(Math.max(0, size - 500));
    }, 900_000);
  }
});
