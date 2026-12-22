# Reproduction: POST /resumes/:id/review returns 500 when the resume has an experience or an education entry
Ran on commit b9bbbd6, stub provider, real MongoDB and Redis (integration harness). Output: review-500-repro.txt (same directory).

1. Start the integration stack (docker-compose.integration.yml, mongo + redis) and the API.
2. Sign in as a seeker. POST /api/v1/resumes with {"title":"b","summary":"s","skills":["js"],"experience":[{"title":"Dev","company":"Acme","startDate":"2020-01"}],"education":[]} -> 201.
3. POST /api/v1/resumes/<id>/review -> 500 {"code":"INTERNAL"}.
   The same call for a resume with empty experience and education -> 200.
Server log: "RangeError: Maximum call stack size exceeded" at backend/src/ai/privacy/maskAttributes.js:61 (maskValueForProvider),
called from backend/src/ai/services/resumeReviewer.service.js:12. maskValueForProvider walks Object.entries() of a Mongoose
subdocument (circular $parent / $__ properties) without a cycle guard. Introduced by commit 5db1644 (audit M5).
