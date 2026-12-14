# Queue operations: retries, dead letters, replay (D2)

- **Retry budget per queue:** `backend/src/queue/retryBudgets.js`; every queue has an explicit entry (all 3 today, as before), none may exceed 5, a test fails if a queue has none.
- **Dead letter:** after its last attempt (or an unrecoverable error) the AiJob row becomes `failed_needs_review`: durable and visible per organization. BullMQ's own failed job is kept for a day.
- **Replay:** `node backend/scripts/replay-failed.js --org <orgId> [--type T] [--limit N] [--apply]`. Dry run by default; with `--apply` each row goes failed -> queued by compare-and-set, the stale queue job is removed, the job is re-added with its stored payload and a fresh retry budget. A row that cannot be re-added returns to failed with the reason. Tests: `backend/test/queueReplay.test.js` (fakes for the queue; not run against a real Redis).
- **A poisoned job does not block the queue:** the handler marks it final on the first attempt (unsupported payload or `UnrecoverableError`) and the next job completes (`queueReplay.test.js`, handler level). BullMQ runs jobs independently; a real-Redis version is not written.
- **NOT done:** the quiet-tenant latency under a flood, measured and gated (needs Redis and a load run; the per-org fairness itself is tested in `queueFairness.test.js`).
