# 0033. The API and the worker start serving only after every index is built, and refuse to start if a build fails

Status: Accepted   ·   Date: 2026-12-22

## Context

Mongoose builds a model's indexes in the background after it connects. The constraints that stop a duplicate under a race are unique indexes (one email per user, one application per job and candidate, one result per job and application, one idempotency key per caller, the dedupe keys of notifications and AI results). On a database that is new or empty, `server.js` could start listening, and `worker.js` could take a job, before those indexes existed, and a race in that first window could store a duplicate that the index would later refuse to build over. The integration harness already waited for the builds; the two production entry points did not. A build that fails (typically a unique index over rows that already hold duplicates) was reported nowhere the operator would look: the process kept serving without the constraint.

## Decision

1. `config/db.js::waitForIndexes()` loads every `*.model.js` (so a process that has not imported a model yet still registers it) and awaits `Model.init()` for all of them. It logs `mongodb indexes ready` with the model count.
2. `server.js` and `worker.js` call it right after `connectDb()`, before the server listens and before the workers start.
3. A failed build rejects with `index build failed for model <Model> (collection <name>): <driver message>`; the existing `start().catch` logs it and exits with code 1. The orchestrator then shows a crash loop with the cause in the log, instead of a running service without its constraints.

## Consequences

- A start is slower by the time the builds take: on an empty database it is a fraction of a second; on a large existing collection a new index build can take minutes, and `/ready` is not 200 meanwhile. That is deliberate: a rolling deploy keeps the old instances until the new one is ready.
- A deploy that adds a unique index over data that already holds duplicates now fails loudly at start. The fix is to remove the duplicates (the message names the model), not to bypass the check.
- Tested against a database that does not exist yet, with the real entry files: they answer or start workers only with the indexes present, and on a database seeded with duplicate users both exit 1 and name the model.

## Enforced by

- Commit subject: "backend: server and worker wait for the unique indexes to be built and fail the start, naming the model, when a build fails (ADR 0033)"
- Test: `backend/test/integration/startupIndexes.test.js` (3 tests)
- Runbook: "The API or worker exits at start with: index build failed" in `docs/RUNBOOK.md`
