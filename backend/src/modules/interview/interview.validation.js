const { z } = require('zod');
const { objectId, cursor } = require('../../lib/validators');

// Either targetRole (seeker practice flow) or jobId (recruiter flow,
// generating questions grounded in a specific posting) — never both, never
// neither. See InterviewGeneratorPage.jsx / MockInterviewPage.jsx.
// A role name is one line of printable text: no control characters (a newline would start a new line of the prompt the role is written into)
// and no lone surrogates (not valid text). Found by the Schemathesis job. The control-character rule is a plain pattern because it is published
// in the OpenAPI document and a fuzzer has to be able to read it; the surrogate rule is a refine, because a pattern cannot tell a lone
// surrogate from the two halves of an emoji without the `u` flag.
// Printable ASCII (space to ~) or anything from U+00A0 up, which leaves out the C0 and C1 control characters and DEL.
const NO_CONTROL_CHARACTERS = /^[ -~\u00a0-\uffff]*$/;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const generateInterviewSchema = z.object({
  body: z
    .object({
      targetRole: z
        .string()
        .min(2)
        .max(120)
        .regex(NO_CONTROL_CHARACTERS, 'Use one line of plain text')
        .refine((value) => !LONE_SURROGATE.test(value), 'Use one line of plain text')
        .optional(),
      jobId: objectId.optional(),
      type: z.enum(['technical', 'behavioral', 'screening']).default('behavioral'),
    })
    .refine((data) => Boolean(data.targetRole) !== Boolean(data.jobId), {
      message: 'Provide exactly one of targetRole or jobId',
    }),
});

const startMockSessionSchema = z.object({
  body: z.object({ interviewSetId: objectId }),
});

const respondSchema = z.object({
  params: z.object({ sessionId: objectId }),
  body: z.object({ answer: z.string().min(1).max(4000) }),
});

const listSessionsSchema = z.object({ query: z.object({ cursor: cursor.optional() }) });
const sessionIdSchema = z.object({ params: z.object({ sessionId: objectId }) });

module.exports = { generateInterviewSchema, startMockSessionSchema, respondSchema, listSessionsSchema, sessionIdSchema };
