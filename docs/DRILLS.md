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

## Rehearsal of 26 December 2026 (stage C, item 13)

All on one Windows machine, Docker Desktop, API and worker as local node processes, synthetic data, the stub AI provider. Nothing here is a measurement of production.

| Fault | What was done | Result | Evidence |
|---|---|---|---|
| Previous release on the newer data, and back | `node ops/drills/drills.js rollback`: the current release (c27ec9e) writes a job, three applications, one move and one withdrawal; the release before the withdraw feature and the credential version (41458a5, a git worktree) is started on that database; the current release is started again on what the older one wrote | Both starts were ready in 5.2 s (current), 3.7 s (older) and 3.2 s (current again). The older release answered sign-in, job read and list, a move of a live application and a new sign-up (all 200 or 201), and refused to move the withdrawn application (409). The current release again read what the older one wrote and moved it on. From stopping the current release to the first answers of the older one and back: 9.5 s. **Not measured: pulling an image, a platform's own rollback, a schema change with a migration (this range has none; the one migration is an index).** | `docs/evidence/drill-rollback-2026-12-26.json` |
| Redis loses everything with 7 AI jobs waiting in it | `node ops/drills/drills.js redis-lost`: submit jobs with no worker, `FLUSHALL`, start a worker with a 5 s sweep age | Nobody was signed out (`/auth/me` 200), the API stayed ready (`/ready` 200), the 7 rows were still `queued`; after the worker started the sweeper put all 7 back and **all 7 were `done` after 6.0 s**. With the defaults (sweep age 5 min, interval 60 s) the wait for a lost job is **5 to 6 minutes (computed from the settings, not measured)**. The rate-limit counters are lost with Redis, so the limits start again from zero. | `docs/evidence/drill-redis-lost-2026-12-26.json` |
| Worker killed while it holds jobs | the existing worker-kill drill, run again on the current code | 2 jobs were `processing` at the kill, 5 `done`; **all 7 `done` 65.5 s after the restart (lease 20 s), none lost** | `docs/evidence/drill-worker-kill-2026-12-26.json` |
| Restore from a backup, with a size | `node backend/scripts/restore-timing.js --docs 200000` | 200,000 documents, 60 MB of data (84 MB dump): **backup 6.1 s, restore 12.9 s, verify 3.5 s**, integrity ok. That is one size on one machine; how it grows with size was not measured. | `docs/evidence/restore-timing-2026-12-26.json` |
| AI service down, Redis restart, Mongo slow | the simulated game day (CI), scheduled run on f07d775 | passed (run 51934839224). The local run of 20 Dec 2026 above is the detailed record. | GAMEDAY.md |

Found by the rehearsal: nothing that needed a code change. One thing to know: a Redis that loses its data is survived only because the jobs are rows in MongoDB, and a job lost that way waits for the sweeper, 5 to 6 minutes with the defaults.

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

## Load with realistic traffic (26 December 2026, stage C, item 14)

Command: `node ops/drills/drills.js load --out docs/evidence/load-realistic-2026-12-26.json`. Evidence: `docs/evidence/load-realistic-2026-12-26.json`.

What it does: 5 recruiter organisations, 15 open jobs, 93 job seekers with a résumé and two applications each. Each virtual person loops with 0.5 to 1.5 s of thinking time between requests. Seekers read their notifications, matches, applications and résumés and sometimes sign in. Recruiters list jobs and candidates, search, and move applications. Steps of 10, 30, 60 and 120 people ran for 20 s each, on one machine that was also running other projects' tests. The drill lifts the rate limits so it measures what the server carries, not what the limits allow. The password-hash settings stay at their defaults.

| People | Requests per second | p50 | p95 | p99 | Server errors | Sign-in p50 / p95 |
|---|---|---|---|---|---|---|
| 10 | 9.3 | 11 ms | 310 ms | 394 ms | 0 | 352 / 424 ms |
| 30 | 27 | 12 ms | 346 ms | 439 ms | 0 | 365 / 483 ms |
| 60 | 54 | 13 ms | 368 ms | 507 ms | 0 | 410 / 682 ms |
| 120 | 96.6 | 20 ms | 715 ms | 1900 ms | 0 | 810 / 4676 ms |

The 409 answers are recruiters moving an application to a state it cannot go to from where it is; they are correct refusals and are counted apart from errors. At 120 people the API used about 3.2 cores of CPU.

First bottleneck: **sign-in**. It costs about 350 ms even with 10 people, because the password check is a cost-12 bcrypt hash, and it is the only route whose p95 grows without limit. At 120 people hashes wait for one of 3 slots. Every other route stays under 600 ms at p95 (the slowest is the candidate search, 819 ms at 120 people).

Decision, no code change: the cost factor and the hash slots are the security settings of the sign-in defence (ADR on the hash queue; a full queue answers 503 instead of waiting). Lowering the cost or raising the slots to make this number look better would weaken or change that, so I left them. In this drill each person signs in far more often than a real session does (155 of 2,185 requests, 7%), so the 4.7 s is a worst case, not an expected one.

Not measured: a second API instance, a real network between client and server, data larger than 93 seekers, and the real AI service under load.
