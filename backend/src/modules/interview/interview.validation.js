const { z } = require("zod");

// Either targetRole (seeker practice flow) or jobId (recruiter flow,
// generating questions grounded in a specific posting) — never both, never
// neither. See InterviewGeneratorPage.jsx / MockInterviewPage.jsx.
// One line of printable text: no control characters (a newline would start a new line of the prompt the role is written into) and no lone
// surrogates (not valid text). Found by the Schemathesis job.
const ONE_PRINTABLE_LINE = /^[^\p{Cc}\p{Cs}]*$/u;

const generateInterviewSchema = z.object({
  body: z
    .object({
      targetRole: z
        .string()
        .min(2)
        .max(120)
        .regex(ONE_PRINTABLE_LINE, "Use one line of plain text")
        .optional(),
      jobId: z.string().optional(),
      type: z
        .enum(["technical", "behavioral", "screening"])
        .default("behavioral"),
    })
    .refine((data) => Boolean(data.targetRole) !== Boolean(data.jobId), {
      message: "Provide exactly one of targetRole or jobId",
    }),
});

const startMockSessionSchema = z.object({
  body: z.object({ interviewSetId: z.string() }),
});

const respondSchema = z.object({
  params: z.object({ sessionId: z.string() }),
  body: z.object({ answer: z.string().min(1).max(4000) }),
});

module.exports = {
  generateInterviewSchema,
  startMockSessionSchema,
  respondSchema,
};
