# Unused code sweep

Every backend route that no screen of the web app calls, and every function that nothing else refers to, with what was done about it.
Produced by `node scripts/sweep-unused.js` (a text heuristic: a name used in another file counts as a caller, so it can miss a function
that is only called through a dynamic name). The output before and after is saved in `docs/evidence/product-gaps/sweep-before.txt` and
`docs/evidence/product-gaps/sweep-after.txt`.

## Routes with no caller in the web app

Before: the script reported 5 of 78; six routes really had no caller. `GET /coaching/sessions` was counted as called only because of a client function (`listSessions`) that no screen used, so the script took the function for a caller. Deleting the function (below) made the script report the sixth, and the table lists all six. After: 4 (the two built ones now have a screen, and the script reports 4 of 79; the 79th route, `PATCH /organizations/members/:membershipId`, has a caller on the Team page).

| Route | Decision | Why |
| --- | --- | --- |
| `GET /candidates/search` | **Built** | A recruiter feature with no screen. The page is "Search candidates" (`/app/candidate-search`), with an optional job filter, the matched skills, a note when only keywords were used, and a link to the candidate. |
| `GET /feedback` | **Built** | Notes could be written but not read. The page is "Feedback" (`/app/feedback`) for administrators. |
| `GET /coaching/sessions` | Stays | The coach screen starts a session on each visit and has no history list. The route is part of the API and is tested; the unused client function was deleted (below). A history screen is a product decision, not a gap in what exists. |
| `POST /coaching/sessions/:sessionId/messages/stream` | Stays | The web app uses the non-streaming message route. The streaming route is for API clients that want the answer as it is written; it is covered by `integration/operatorInjection.test.js` and the unit tests for the stream. |
| `POST /learning/plans` | Stays | The Learning screen shows recommendations; proposing a plan is an API action that queues work and is covered by the agent-run tests. No screen asks for it today. |
| `GET /agent-runs/:runId` | Stays | The coach screen answers a pending approval with `POST /agent-runs/:runId/decision`, which does have a caller. The read route lets a client that reloaded find what a run is waiting for; it is covered by `integration/agentRuns.test.js`. |

## Functions with no caller anywhere

Before: 4. After: 0.

| Function | Decision |
| --- | --- |
| `coaching.repository.listGoalsByUser` | Deleted |
| `membership.repository.findAllByUserId` | Deleted |
| `session.repository.listActiveForUser` | Deleted |
| `features/coaching/api.js listSessions` (frontend) | Deleted |

Deleted earlier in this work: `membership.repository.updateStatus` (the function that nobody called, which is why nobody could join; ADR 0037).

## Functions called by tests only

Before: 9. After: 8 (`outbox.repository.countByStatus` was deleted: no test or code used it, only the list of repository functions that do not start with an organization id).

These stay: a test is their caller, and the test is what keeps a rule true.

| Function | Why it stays |
| --- | --- |
| `candidateRanker.explainRanking` | `privacyOutbound.test.js` uses it as the probe of what is sent to the model about a candidate. |
| `resumeParser.structureResume` | `resumeParserSecurity.test.js` calls it to test the parser's output checks apart from text extraction. |
| `errorReporter.resetCounters` | Test seam: counters are process-wide. |
| `mailer.devOutbox` | The development mailbox the tests read to find a link that would have been e-mailed. |
| `orgQueueFairness.priorityFor`, `resetMemory` | Pure function and test seam of the fairness rule. |
| `coaching.service.cacheStats` | Read by `coachCacheAndStream.test.js` to prove the cache was hit. |
| `features/resumes/hooks.js parsePollInterval` | Exported so its test can check the polling rule apart from the component. |
