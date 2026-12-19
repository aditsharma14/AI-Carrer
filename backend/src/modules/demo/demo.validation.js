const { z } = require('zod');

const demoLoginSchema = z.object({
  body: z.object({ account: z.string().min(1).max(40) }).strict(),
});

module.exports = { demoLoginSchema };
