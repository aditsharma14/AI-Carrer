# Consistency model (D1)

What is atomic, what is eventually consistent, and what ordering and duplicate-delivery guarantees each multi-step write has. Every claim names the test
that backs it. "Real DB" tests run in CI only (MongoDB replica set and Redis); the unit tests run anywhere.

## Atomic (one MongoDB transaction: all or nothing)

| Write | Steps that commit together | Test |
|---|---|---|
| Sign-up | user, organization, membership, session | `backend/test/integration/atomicWrites.test.js` (a failure creating the membership leaves none of the four; the same email can sign up again) |
| Apply to a job | application row, the job's `applicantCount`, and the outbox row for the notification | same file (a failed counter leaves no application); `backend/test/integration/idempotencyOutbox.test.js` (a rolled-back apply leaves no outbox row) |
| Resume write | resume and its current version pointer; a new version and the pointer move; delete of resume with all versions | same file (each has a failure case and a success case) |
| Application status change | the status and its history entry, by one compare-and-set on the status we read | `backend/test/applicationModel.test.js` |

## Eventually consistent (committed first, finished later, at least once)

| Follow-up | Mechanism | Guarantee | Test |
|---|---|---|---|
| Notification after apply | transactional outbox, relay | delivered at least once; a duplicate delivery still leaves one notification; two relays racing deliver once | `backend/test/integration/idempotencyOutbox.test.js` |
| Crash between commit and delivery | the outbox row survives | a relay started later delivers it; a handler that fails once is retried | same file |
| AI jobs | `AiJob` row then BullMQ job with `jobId` = the row id | a stranded row is enqueued once by the sweeper, two sweepers at once still once | `backend/test/integration/sweeper.test.js` |
| Embeddings after a resume or job write | embed job | a duplicate delivery or a retry writes each chunk once and calls the provider once; a partial failure is repaired by the retry | `backend/test/integration/embeddings.test.js` |
| Job process killed mid-run | at-least-once queue delivery | the job is requeued and finishes once; started twice, recorded once (real SIGKILL, CI only) | `backend/test/idempotencyOutboxFlight.test.js`, `backend/test/chaosDelivery.test.js` |

## Ordering and duplicates

- **Duplicate requests:** `Idempotency-Key` on POST: a retry returns the same result and creates nothing twice; the same key with a different body is 422; 20 concurrent requests with one key create one job (`backend/test/integration/idempotencyOutbox.test.js`).
- **Concurrent status changes:** the second writer loses with 409 and nothing is overwritten (`backend/test/applicationModel.test.js`, which also runs 2400 random operations against a separately written reference model with fixed seeds 1 to 8; a failure message carries the seed and step).
- **Pipeline order:** one step forward at a time, rejection from any non-final stage, `hired` and `rejected` final: all 36 (from, to) pairs are checked against the model.
- **Approval of an agent write:** a run that wants to write pauses as `awaiting_approval`, records the pending action and writes nothing until approved (`backend/test/integration/agentRuns.test.js`).
- **Delete and export:** export returns only the caller's data; deletion removes the person from every collection, the vectors, the files and the queue, leaves other tenants alone, and refuses to remove the last administrator (`backend/test/integration/accountLifecycle.test.js`). Deletion is not one transaction across MongoDB, files and the queue: it is an ordered sequence that is safe to re-run. GAP: no test kills it half way and re-runs it.
- **Cache vs database:** a cache can be stale for its TTL (session and membership caches); revocation is not instant across API instances. GAP: the TTL matrix is task D3.

## Not guaranteed

Cross-tenant ordering, exactly-once delivery (at-least-once with idempotent handlers is what is built), and reads that see the latest write on every API instance at once.
