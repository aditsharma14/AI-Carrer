# 0046. Candidate lists and searches have a bounded cost, and a cached summary follows the resume

Status: Accepted   ·   Date: 2026-12-26

## Context

Three defects of the recruiter's candidate screens, each reproduced before it was changed:

- **CAR-1.** The cached AI summary of a candidate was keyed by job and resume only. After the candidate edited the resume the recruiter was shown the summary of the OLD text for up to 24 hours (test/integration/candidateSummaryFresh.test.js failed with the old key: the second summary said "first text of the resume").
- **CAR-3.** `GET /jobs/:jobId/candidates` answered with every applicant, and read each applicant's user with a query of its own.
- **CAR-2.** A candidate search loaded up to 2,000 applications, their resumes and chunks into the server process, and ranked them there. That work blocks the event loop, so every other request waits for it.

## Decision

**CAR-1.** One key builder, `modules/matching/candidateSummaryKey.js`: `candidate-summary:<job>:<resume>:<current version of the resume>`. The click (matching.service) and the pre-warm after ranking (candidateRanking.processor) both call it, so they can never differ. A new version is a new summary; the same version still costs nothing (a second click did not ask the model again). Not in the key: the match score and skills the summary is also written from; a re-run of matching can still show a summary written from the earlier score for up to a day.

**CAR-3.** The list is a page of 50 (cursor, no `limit` parameter, like every list: test/apiContract.test.js). Scored applicants come first, best score first (ties by id), then the applicants nobody has scored, newest first. The cursor names where the page ended (last score and id, and the number of rows before it, which is the rank; or the createdAt cursor of the unscored part). One read of the page of scores, one of the stages of those applications, ONE of the names of everyone on the page. **Database operations per request: 8 for a page of 1, 5, 50 or 100** with 135 applicants (test/integration/candidateListPages.test.js); before: 3 + one per applicant. Opening the list is audited once; asking for the next page is not a second view. Screens: the ranking page already had Load more; the screening table now has it (it silently stopped at the first page). The "not ranked yet" note counts the rows loaded so far.

**CAR-2, measured first** (test/integration/candidateSearchSize.test.js: real MongoDB and Redis, about 2 KB of resume text per applicant, stub embeddings so the vector leg runs; median of 3 searches over HTTP; the event loop's longest block is the delay another request can meet; memory is the peak heap over the start, noisy because of garbage collection):

| applicants | search time | longest block of the event loop | peak heap over start |
|---|---|---|---|
| 100 | 181 ms | 56 ms | 4 MB |
| 1,000 | 824 ms | 422 ms | 60 MB |
| 2,000 | 1,632 ms | 739 ms | 21 to 67 MB between runs |

About 0.4 ms of blocked event loop per applicant. **Decision: a search takes the newest 500 applications** (`SEARCH_APPLICATION_LIMIT`), and the response and the screen say how many older ones were left out (`olderLeftOut`; "Searched the newest 500 applicants. 1500 older applications were left out. Choose a job to search the applicants of that job."). After: 1,000 applicants, 500 searched: 291 ms, block 99 ms; 2,000 applicants, 500 searched: 498 ms, block 230 ms (the block varies between runs by a factor of two; the limit is chosen so that it stays under the quarter of a second used here as what a person does not notice). **That quarter of a second is a choice, not a measurement:** with a different budget the limit moves (0.4 ms per applicant).

## Consequences

- A recruiter with more than 500 applications and no job chosen does not search the oldest ones, and is told so. A job filter searches that job's newest 500.
- The summary key costs one more read (the resume's current version) per click.
- The block per applicant is still there: the real fix for large pools is to move ranking out of the request (a worker, or the Python service), not done.

## Enforced by

test/integration/candidateSummaryFresh.test.js, test/cacheCorrectness.test.js, test/integration/candidateListPages.test.js, test/integration/candidateSearchSize.test.js, frontend src/features/screening/AiScreeningPage.test.jsx and src/features/candidate-search/CandidateSearchPage.test.jsx.
