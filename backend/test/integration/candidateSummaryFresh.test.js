import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { startHarness } = require("./support/harness");
const { createUserWithOrg } = require("./support/factories");
const { login } = require("./support/session");

// CAR-1: the cached candidate summary was keyed by job and resume only, so after the candidate edited the resume the recruiter was shown the
// summary of the OLD text for up to 24 hours. The summary is a function of the resume's current version: a new version is a new summary.
const PASSWORD = "correct-horse-battery";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const resume = {
  title: "CV",
  summary: "first text of the resume",
  skills: ["Python", "SQL"],
  experience: [{ title: "Developer", company: "Acme", startDate: "2020" }],
  education: [],
};

describe("the candidate summary follows the resume", () => {
  let harness;
  let seeker;
  let recruiter;
  let workers;
  let asked;
  beforeAll(async () => {
    harness = await startHarness();
    await harness.reset();
    const { startAiWorkers } = require("../../src/queue/workers/aiWorker");
    workers = startAiWorkers();
    seeker = await login(
      harness,
      await createUserWithOrg(harness.mongoose, {
        role: "seeker",
        password: PASSWORD,
        name: "Priya",
      }),
    );
    recruiter = await login(
      harness,
      await createUserWithOrg(harness.mongoose, {
        role: "org_admin",
        password: PASSWORD,
        name: "Recruiter",
      }),
    );
  }, 120_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await Promise.all(
      (workers || []).map((w) => w.close(true).catch(() => {})),
    );
    await harness.stop();
  });
  async function settle(ms = 30000) {
    const jobs = harness.mongoose.connection.collection("aijobs");
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (
        (await jobs.countDocuments({
          status: { $in: ["queued", "processing"] },
        })) === 0
      )
        return;
      await sleep(250);
    }
    throw new Error("AI jobs did not settle");
  }

  it("edit the resume, get a new summary; no edit, the cached one", async () => {
    const hiringAgent = require("../../src/ai/agents/hiringAgent");
    const resumeRepository = require("../../src/modules/resumes/resume.repository");
    asked = [];
    vi.spyOn(hiringAgent, "summarizeCandidate").mockImplementation(
      async ({ candidateOrgId, resumeId }) => {
        const current = await resumeRepository.findByIdScoped(
          candidateOrgId,
          resumeId,
        );
        const text = current.currentVersionId.structuredData.summary;
        asked.push(text);
        return `Summary of: ${text}`;
      },
    );

    const created = await seeker.request("POST", "/resumes", { body: resume });
    expect(created.status).toBe(201);
    const resumeId = created.body.id;
    const job = await recruiter.request("POST", "/jobs", {
      body: {
        title: "Data Engineer",
        description: "Build Python and SQL pipelines for analytics.",
        requiredSkills: ["Python", "SQL"],
        status: "open",
      },
    });
    const jobId = job.body.id;
    await settle();
    expect(
      (await seeker.request("POST", `/jobs/${jobId}/apply`, { body: {} }))
        .status,
    ).toBeLessThan(300);
    await settle();
    expect(
      (await recruiter.request("POST", `/jobs/${jobId}/match`)).status,
    ).toBeLessThan(300);
    await settle();
    const list = await recruiter.request("GET", `/jobs/${jobId}/candidates`);
    const candidateId = (list.body.candidates ||
      list.body.items ||
      list.body)[0].id;
    const summary = () =>
      recruiter.request(
        "POST",
        `/jobs/${jobId}/candidates/${candidateId}/summary`,
      );
    asked.length = 0; // the pre-warm after ranking may have asked once already

    const first = await summary();
    expect(first.body.summary).toBe("Summary of: first text of the resume");
    const again = await summary();
    expect(again.body.summary).toBe(first.body.summary);
    const calls = asked.length;
    expect(calls).toBeLessThanOrEqual(1); // cached (or warmed): the second click did not ask again

    expect(
      (
        await seeker.request("PATCH", `/resumes/${resumeId}`, {
          body: { summary: "second, edited text" },
        })
      ).status,
    ).toBe(200);
    const edited = await summary();
    expect(edited.body.summary).toBe("Summary of: second, edited text");
    expect(asked.at(-1)).toBe("second, edited text");
  }, 180_000);
});
