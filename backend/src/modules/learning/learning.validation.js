const { z } = require('zod');
const { objectId } = require('../../lib/validators');

// skillGapReportId names one of the caller's own reports; omitted means "the latest". It must be an id: an object such as {"$in": [...]} used to
// reach the Mongo filter on POST /learning/plans (audit round 1, M3).
const recommendationsSchema = z.object({ query: z.object({ skillGapReportId: objectId.optional() }) });
const proposePlanSchema = z.object({ // the body is optional: no body means "the latest report", as before
  body: z.object({ skillGapReportId: objectId.optional() }).optional() });

module.exports = { recommendationsSchema, proposePlanSchema };
