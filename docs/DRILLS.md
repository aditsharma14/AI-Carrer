# Operations drills

Five drills, each with a record of what was done, what was measured and what it found. All use synthetic data, the stub AI provider and no real accounts or keys. Numbers are from **one Windows machine with Docker Desktop**, not from production; they show how the system behaves, not how fast a production host is.

| # | Drill | Evidence | Found a defect? |
|---|---|---|---|
| 1 | Game day: AI service kill, Redis restart, Mongo slow, queue backlog under load | docs/GAMEDAY.md, docs/GAMEDAY_POSTMORTEM.md, `docs/evidence/gameday-local-2026-12-20-results.json` | yes, a slow AI-kill fallback (OBS-F4) and a harness traffic budget |
| 2 | Backup, then restore into an empty database, then smoke checks | docs/BACKUP_RESTORE.md, `docs/evidence/backup-restore-drill-2026-12-20.txt` (26 collections, 16 documents, integrity ok, 30 smoke checks passed) | no |
| 3 | Rotate both JWT secrets | `docs/evidence/drill-secret-rotation-2026-12-21.json` | no (a limitation, below) |
| 4 | Kill the worker while it holds jobs | `docs/evidence/drill-worker-kill-before-fix-run1..3.json`, `drill-worker-kill-after-fix-run1..3.json` | **yes: jobs lost** |
| 5 | MongoDB primary steps down during traffic | `docs/evidence/drill-mongo-stepdown-2026-12-21.json` | no (a limitation, below) |

Drills 3 to 5 are run by `node ops/drills/drills.js <secret-rotation | mongo-stepdown | worker-kill> --out file.json` (`ops/drills/drills.js`): it brings up MongoDB (a replica set) and Redis from `docker-compose.integration.yml`, starts the API and worker as its own child processes, does the steps, stops everything it started and removes the containers.

## Drill 3: rotate the JWT secrets

**Question.** What happens to people who are signed in when `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are replaced?

**Steps and result** (`drill-secret-rotation-2026-12-21.json`). Sign up and sign in; with the old secrets an access token gets `GET /auth/me` 200 and the refresh cookie gets `POST /auth/refresh` 200. Stop the API, start it with new secrets: ready after 2,670 ms. Then the old access token gets **401**, the old refresh cookie gets **401**, a fresh sign-in gets 200 and the new token gets `/auth/me` 200.

**Postmortem.** It works as designed and as the runbook says: rotation signs everyone out, with no overlap. There is no way to accept both old and new secrets for a while, so a rotation is visible to every user. This is acceptable for a leak response; it is a cost for routine rotation. Steps: docs/RUNBOOK.md "Rotate the JWT secrets". Not tested: rotation across several API instances (they must all get the new value before traffic returns).

## Drill 4: kill the worker while it holds jobs

**Question.** If the worker process is killed (a crash, an out-of-memory kill, a bad deploy) while it is working, are the jobs lost?

**Steps.** Start the API; create a resume; submit 5 ATS-score jobs (all 202). Start a worker; as soon as the first job leaves `queued`, kill the worker with SIGKILL (no clean shutdown). Start a replacement worker and watch the five jobs for up to 120 s (later 150 s).

**Before the fix** (`drill-worker-kill-before-fix-run1..3.json`, three runs). Right after the kill, 5 of 5 jobs were `processing`; **after 120 s all 5 were still `processing`**, in all three runs: nothing recovered them. **Jobs were lost.**

**Cause.** The row stays `processing` with a lease (`AI_JOB_LEASE_MS`, 10 minutes). BullMQ redelivered the job, but the redelivery found the lease running and threw "being processed by another delivery" (`backend/src/queue/runAiJob.js`); after its attempts BullMQ gave up. The sweeper (`backend/src/queue/sweeper.js`) only looked at rows in `queued`, so no component ever set the row back. The user's poll never ended.

**Fix** (test first: `backend/test/integration/sweeper.test.js`, "a job whose worker died while holding it", 3 tests). The sweeper also finds `processing` rows whose lease has run out, sets them back to `queued` with a compare-and-set on status and lease (`reclaimExpired` in `aiJob.repository.js`; two sweepers cannot both win), removes a finished BullMQ job that is still kept under that id, and adds the job again. A job whose lease is still running is left alone.

**After the fix** (`drill-worker-kill-after-fix-run1..3.json`, lease 20 s and sweep interval 5 s for the drill). 5 of 5 jobs `done` in all three runs, **about 66 s after the start (67.5, 66.2, 66.5 s)** and none lost. That time is longer than the 20 s lease alone; the rest was not measured separately (the stalled-job check and the retry backoff of BullMQ are the likely parts), so read it as a measurement of the whole path, not of one timer. **With the production defaults the worst case is longer:** the lease is 10 minutes, so a lost job comes back about 10 minutes plus one sweep after it was last updated; shorten `AI_JOB_LEASE_MS` only above the longest job you expect, or a slow job will be run twice. Runbook: docs/RUNBOOK.md "A worker died and jobs stay processing".

**Round 1 re-run, after the heartbeat and the claim token** (`docs/evidence/drill-worker-kill-round-1-m3.json`, 60 submissions, of which 7 were accepted (202) and the rest were refused with 429 by a limit on AI submissions that the drill does not change; lease 20 s, sweep 5 s). The drill now **fails unless at least one job was `processing` at the kill**: the audit's re-run of the old drill showed all five jobs `done` at the kill, so it had killed nothing (`docs/audit/round-1/G-worker-kill-rerun.json`). In this run 1 job was `processing` and 6 were `done` at the kill; after the restart that job was back in `queued` **22.9 s** after the replacement worker started, and all 7 were `done` **62.7 s** after it, none lost. The 66 s of the older runs is therefore: about 23 s for the lease (20 s) plus the sweep (5 s) to put the row back, and about 40 s more before the work finished again. That remainder was not separated further; BullMQ's own defaults for its lock and stalled-job check (30 s each, not set in this repository) are the likely cause, so read it as the whole path, not as one timer.

**Not covered.** The kill happened when the job had left `queued`, not at a chosen line inside a handler; the stub provider makes the jobs very short. A crash between "result computed" and "result saved" repeats the work (the handlers are meant to be idempotent, `runAiJob.js`).

## Drill 5: the MongoDB primary steps down during traffic

**Question.** Does the API return errors while the database has no primary?

**Steps** (`drill-mongo-stepdown-2026-12-21.json`). A signed-in user sends one request every 150 ms for 45 s, alternating a write (`POST /resumes`) and a read (`GET /resumes`). At 10 s the primary is told to step down for 8 s (`replSetStepDown`, forced because the set has one node). A first attempt without `force` did nothing (no electable secondary) and is not counted.

**Result.** 195 requests, **0 failed** (no 5xx, no network error). The slowest request before the step-down took 85 ms; the slowest **after it took 8,135 ms**: a request waited for the election instead of failing.

**Postmortem.** The driver's retry and server-selection wait hid the outage from the caller. The cost is time: for about 8 s, requests hang. That is acceptable for a short election and bad for a long one (the driver waits up to its server-selection timeout, 30 s by default, before it errors), and the browser client has no request timeout of its own. Nothing was changed; if a hang matters more than a retry, set `serverSelectionTimeoutMS` lower and let the page show the error state (it has one for every fetch, docs/FRONTEND.md). Limits: one node, so no real failover to a second member; Atlas elections can differ.

## Findings that stay open

Each is written up with its reason, risk and workaround in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

- JWT rotation has no overlap (drill 3).
- A long election makes requests hang before they fail (drill 5).
- The default lease makes crash recovery slow, about 10 minutes (drill 4).
- Drills 1 and 2 findings: docs/GAMEDAY_POSTMORTEM.md and docs/BACKUP_RESTORE.md ("Targets (not measured)").
