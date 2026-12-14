# Mutation notes (T4)

Source: `mutation-report-claims` artifact of the nightly run 49132167197 (claims-path subset, real MongoDB in CI).
Not re-run locally: there is no MongoDB here.

| File | Killed | Survived | NoCoverage |
| --- | --- | --- | --- |
| agentRun.repository.js | 8 | 1 | 20 |
| aiJob.repository.js | 14 | 2 | 39 |

Per function (counted from the report):

- `claimAwaiting` (agentRun): 7 killed, 1 survived (`{ new: false }` replaced by `{}`; line 29).
- `claim` (aiJob): 13 killed, 2 survived (`{ new: true }` replaced by `{}` or `false`; line 36).
- Every other function (`create`, `appendStep`, `finish`, `setAwaiting`, `findByIdScoped`, `findStaleQueued`, `complete`, `release`, `markFailed`) is NoCoverage in this subset: the claims-path tests do not call them. Other suites do, but the subset run does not include them.

Reading: the score of the subset is low because of NoCoverage, not because of weak assertions on the covered functions.
The survivors are option literals on `findOneAndUpdate`; a test asserting that the returned document is the updated one would kill them.

Note: `listFailed` and `requeueFailed` (queue replay) add unmutated code to `aiJob.repository.js`, which can lower the nightly floor (22) when the full run covers them.

Needs-owner: a full real-DB mutation run and the decision on the floor.
