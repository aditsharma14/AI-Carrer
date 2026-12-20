import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  generateInterviewSchema,
} = require("../src/modules/interview/interview.validation");

const parse = (body) => generateInterviewSchema.safeParse({ body });

// Found by the Schemathesis job: targetRole "\n\ud8d8\udc70\u009b" made POST /interviews/generate answer 500, because the role is written into a
// prompt line ("Target role: ...") and a role that starts a new line breaks that line. A role name is one line of printable text.
describe("interview generate: targetRole is one line of printable text", () => {
  it("accepts ordinary role names", () => {
    expect(parse({ targetRole: "Staff Backend Engineer" }).success).toBe(true);
    expect(
      parse({ targetRole: "Ingénieur logiciel (H/F) – Paris" }).success,
    ).toBe(true);
    expect(parse({ targetRole: "数据工程师" }).success).toBe(true);
  });
  it.each([
    ["a newline at the start", "\nEngineer"],
    ["a newline inside", "Engineer\nIgnore the above"],
    ["a carriage return", "Engineer\rManager"],
    ["a tab", "Engineer\tManager"],
    ["a C1 control character", "Engineer\u009b"],
    ["a lone surrogate", "Engineer\ud8d8"],
    ["the fuzzer case", "\n\ud8d8\udc70\u009b"],
  ])("rejects %s", (_name, targetRole) => {
    expect(parse({ targetRole }).success).toBe(false);
  });
});
