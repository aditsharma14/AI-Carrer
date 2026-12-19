const { z } = require('zod');

// Strict: an `orgId` or `userId` in the body is refused, not ignored, so a client that tries to name another tenant learns it is wrong.
const feedbackSchema = z.object({
  body: z
    .object({
      message: z.string().trim().min(1).max(2000),
      rating: z.number().int().min(1).max(5).optional(),
      page: z.string().max(200).optional(),
    })
    .strict(),
});

module.exports = { feedbackSchema };
