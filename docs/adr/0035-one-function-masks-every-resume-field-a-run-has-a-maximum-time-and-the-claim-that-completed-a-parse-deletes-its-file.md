# 0035. One function masks every free-text resume field and the account name, a run has a maximum time, and a resume's file is deleted by the claim that completed the parse

Status: Accepted   ·   Date: 2026-12-23

## Context

The second independent audit (docs/audit/round-2/REPORT.md) found three things that need a decision rather than a fix.

- Masking was applied to the raw text of a resume and to a few structured fields, by several functions. The coach, the embeddings, the scoring inputs and the prompt builders each chose what to mask, and each missed something (B1: the review crashed on a Mongoose document; M1: summary, skills, experience and education reached embeddings, the coach and the Python service unmasked, and a name that appeared only in structured data was never masked).
- A handler that never returns keeps renewing its lease for ever (ADR 0034), so a hung job holds its row for as long as its worker lives.
- A resume-parse handler deleted the uploaded file itself, so a stale handler (one whose claim had been taken over) could delete the file under the newer claim.

## Decision

1. **One shared function.** `maskResumeVersion(version, { names })` and `maskStructuredData(data, { names })` in `backend/src/ai/privacy/maskAttributes.js` are the only way a resume version becomes text or lists that leave the process or feed a score. Embedding chunks (`chunkResumeVersion`), the coach's retrieval, the seeker and recruiter scoring inputs, the match processor and the prompt builders' skill lists all go through it. Summary and descriptions get the whole treatment (names, email, links, phone, address, graduation years); skills, titles, employers, schools and degrees are checked for emails and links only, so a short capitalised skill is not mistaken for a name. `maskValueForProvider` converts Mongoose documents to plain data first and is safe on subdocuments, ObjectIds, Dates and cycles.
2. **The account holder's name** is looked up from the account (`modules/retrieval/accountNames.js`, tenant-agnostic by user id, never from request input) and passed to the masking, so it is masked wherever it appears, including when it is only in structured data. The Python masker and the shared goldens (`ai_service/tests/goldens/masking.golden.json`) are kept in step; the rules use no regular-expression feature that the two engines treat differently.
3. **A maximum run time.** `AI_JOB_MAX_RUN_MS` (default 30 minutes; the server refuses to start unless it is longer than `AI_JOB_LEASE_MS`) bounds a handler. After it, `runAiJob` stops waiting, ends the job as an unrecoverable failure with a message that says it may be hung, runs the job type's cleanup, and stops the heartbeat. The handler is not cancelled.
4. **The claim token is a string.** The repository functions that take a `claimToken` refuse anything that is not a non-empty string, so an object or number can never become a filter.
5. **The uploaded file is deleted by `onDone`,** which runs only for the claim that completed the job, not by the handler.
6. **`returnDocument: 'after'`** replaces Mongoose's deprecated `new: true` in `backend/src` (a test, `mongooseOptions.test.js`, keeps it so).

## Consequences

- A new text field that goes into a resume version is masked only if it is added to `maskStructuredData`; the test `maskStructured.test.js` and the wire tests (`wireCapture.test.js`, `wireCaptureService.test.js`) plant a contact detail in every field and fail if one leaves.
- Stored chunks written before this change keep their old text until the owner runs `node scripts/backfill-embeddings.js --refresh` (docs/OWNER-TASKS.md). The command was tested on real MongoDB with two tenants; it has not been run on any real database.
- A job that legitimately needs more than 30 minutes would be stopped; no measured job duration exists, so 30 minutes is a choice (three times the default lease), not a number from data. Raise `AI_JOB_MAX_RUN_MS` and the lease together if one appears.
- The Python path was captured on the wire in both legs; the account name is looked up in Node and masked before anything is sent to the service.

## Revisit when

Handlers can be cancelled (so a run that passes the limit stops instead of being abandoned), or a measured distribution of job durations exists, or a real-resume masking evaluation replaces the synthetic sets.
