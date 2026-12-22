# 0034. A heartbeat renews the job lease while a handler runs, every claim has its own token, and a job reclaimed too often stops for review

Status: Accepted   ·   Date: 2026-12-22

## Context

The lease on an AI job is the `updatedAt` of its row. Nothing renewed it while a handler ran, so a handler that took longer than `AI_JOB_LEASE_MS` was taken over by the sweeper while it was still working: the job ran twice, and whichever worker finished last wrote last. Audit round 1 (M1) measured that with a slow worker (`docs/audit/round-1/REPORT.md`). Two more gaps came with it: a worker that crashed on every delivery was reclaimed forever (M2), and a reclaimed row could sit `queued` behind a BullMQ job that had already finished, because BullMQ refuses to add a job with an id it still keeps.

## Decision

1. **Heartbeat.** While a handler runs, `runAiJob` renews the lease every `AI_JOB_HEARTBEAT_MS` (default a third of the lease) with a write that matches only the claim it started with (`heartbeat` in `aiJob.repository.js`). If the write matches nothing, the claim is gone and the heartbeat stops.
2. **A token per claim.** Each successful claim stores a fresh random `claimToken`. `heartbeat`, `complete`, `release` and `markFailed` all require the token to match, so a worker whose job was taken over cannot overwrite a newer worker's result or failure. Those calls without a token change nothing, except `markFailed`, which without one only fails a row that was never claimed (still `queued`).
3. **A reclaim limit.** Each takeover of an expired `processing` row increments `reclaims`. At `AI_JOB_MAX_RECLAIMS` (default 3) the sweeper stops reclaiming and moves the row to `failed_needs_review` with a message that says the worker was lost that many times in a row and the job may crash it.
4. **No reclaimed row waits behind a finished BullMQ job.** Before the sweeper adds a reclaimed or stale-queued job again, it removes the completed or failed BullMQ job with that id.

## Consequences

- A handler can now outlive the lease and still finish once, as long as the worker is alive and its event loop is not blocked for longer than the lease. The lease is no longer "longer than the longest job"; it is "longer than the longest stall of a worker", and it can be lowered with that in mind. The default was not changed: there is no measurement to choose another number.
- A dead worker is still recovered, by the lease running out. Recovery takes the lease, plus up to one sweep, plus whatever BullMQ needs to redeliver (docs/DRILLS.md, drill 4, has the measured path with a 20 s lease). If a reclaimed row's BullMQ job is already finished, the row waits for the next stale-queued pass, `QUEUE_SWEEP_AGE_MS` (default 5 minutes), at worst.
- A job that kills its worker is stopped after a bounded number of tries and shows up for a human, instead of looping. A job that fails the limit for another reason (an unlucky node restart three times) also stops; replaying it from the dead-letter view is the remedy.
- One extra write per heartbeat per running job.

## Revisit when

A measured job duration distribution exists (to choose the lease and heartbeat from data), or a handler needs to be cancelled when its claim is lost (today it is not interrupted; its result is refused at the write).

## Enforced by

- Commit subject: "backend: the lease is renewed by a heartbeat while a handler runs; every claim has its own token that heartbeat, complete, release and markFailed must match; a job reclaimed too often stops at failed_needs_review; a reclaimed row never waits behind a finished BullMQ job (audit M1, M2)"
- Tests on real MongoDB, Redis and BullMQ: `backend/test/integration/leaseHeartbeat.test.js` (6 tests; they cover a handler that outlives the lease, a dead worker, a stale worker's write, a worker killed on every delivery, and a reclaimed row behind a finished BullMQ job); unit tests in `runAiJob.test.js`, `sweeperRoutes.test.js` and `repositoryTransitions.test.js`.
