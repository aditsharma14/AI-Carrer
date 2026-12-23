# 0034. A heartbeat renews the job lease while a handler runs, every claim has its own token, and a job reclaimed too often stops for review

Status: Accepted   ·   Date: 2026-12-22

## Context

The lease on an AI job is the `updatedAt` of its row. Nothing renewed it while a handler ran, so a handler that took longer than `AI_JOB_LEASE_MS` was taken over by the sweeper while it was still working: the job ran twice, and whichever worker finished last wrote last. Audit round 1 (M1) measured that with a slow worker (`docs/audit/round-1/REPORT.md`). Two more gaps came with it: a worker that crashed on every delivery was reclaimed forever (M2), and a reclaimed row could sit `queued` behind a BullMQ job that had already finished, because BullMQ refuses to add a job with an id it still keeps.

## Decision

1. **Heartbeat.** While a handler runs, `runAiJob` renews the lease every `AI_JOB_HEARTBEAT_MS` (default a third of the lease) with a write that matches only the claim it started with (`heartbeat` in `aiJob.repository.js`). If the write matches nothing, the claim is gone and the heartbeat stops.
2. **A token per claim.** Each successful claim stores a fresh random `claimToken`. `heartbeat`, `complete`, `release` and `markFailed` all require the token to match, so a worker whose job was taken over cannot overwrite a newer worker's result or failure. Those calls without a token change nothing, except `markFailed`, which without one only fails a row that was never claimed (still `queued`).
3. **A reclaim limit.** Each takeover of an expired `processing` row increments `reclaims`. At `AI_JOB_MAX_RECLAIMS` (default 3) the sweeper stops reclaiming and moves the row to `failed_needs_review` with a message that says the worker was lost that many times (counted since the job was created or last replayed) and the job may crash it.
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

## Found in review (after the first version)

Reading the first version turned up three gaps and two loose ends. Each has a test written first, on real MongoDB, Redis and BullMQ (`backend/test/integration/finalFailure.test.js`, 7 tests; `backend/test/envSchema.test.js`).

1. **A stopped job skipped its job type's cleanup.** `failExhausted` only set the row to `failed_needs_review`; for a resume parse the Resume stayed `processing` and its uploaded file stayed. The cleanup now lives in a registry (`queue/finalFailure.js`): `runAiJob` registers each job type's `onFinalFailure`, and the sweeper runs the same function after its compare-and-set `failExhausted` won, so exactly one sweeper runs it. A cleanup that throws is logged and does not undo the stop.
2. **A stale handler could run the cleanup.** `onFinalFailure` ran even when `markFailed` returned null (the claim was lost), so a stale worker could delete the file and fail the resume while a newer claim ran. It now runs only if this claim's `markFailed` recorded the failure. The other side effects a stale handler can still cause, and why each is accepted:
   - Guarded by the claim token: `heartbeat`, `complete`, `release`, `markFailed`. `onDone` (notification, the chained ranking job) runs only if `complete` recorded; `onFinalFailure` only if `markFailed` recorded.
   - Not guarded, because the handler cannot be cancelled: the AI provider call itself (extra cost); resume parse `createVersion` (unique on resume and source job, so idempotent) and `setCurrentVersion` (same version); ats-score `updateVersionAtsScore` (deterministic score, last writer wins, explanation text may differ); job-matching `upsertMany` (keyed per application, same inputs); candidate-ranking `setRanks` (deterministic) and the candidate summaries it warms (extra AI cost); interview-generation `createInterviewSet` (keyed by the job id, idempotent); embedding writes (keyed by content hash).
   - One narrow race is listed and not fixed: a stale resume parse deletes the uploaded file after parsing, and a newer claim that has not loaded it yet then finds it gone, fails unrecoverably, and fails the Resume although a version exists.
3. **`requeueFailed` reset attempts but not reclaims**, so a replayed job was stopped again after one more loss. It resets both.
4. **Startup check.** The server refuses to start when `AI_JOB_HEARTBEAT_MS` times three is more than `AI_JOB_LEASE_MS`: a lease shorter than three beats can run out between two beats and take a living worker's job.
5. **"In a row" was wrong.** `reclaims` is a lifetime count, reset only by a replay. The message and the documents now say "counted since the job was created or last replayed".

## Amended in audit round 2

See [ADR 0035](0035-one-function-masks-every-resume-field-a-run-has-a-maximum-time-and-the-claim-that-completed-a-parse-deletes-its-file.md). The stale resume-parse file race noted above is fixed (the file is deleted in `onDone`, by the claim that completed the parse); a job now also has a maximum run time (`AI_JOB_MAX_RUN_MS`); the "lost N times" message counts the run and each reclaim (`AI_JOB_MAX_RECLAIMS + 1`); the claim token must be a string.
