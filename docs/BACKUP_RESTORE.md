# Backup and restore (R4)

## What exists

| Piece | What it does |
|---|---|
| `backend/scripts/backup.js` (`npm run backup -- --uri ... --out DIR`) | Read-only logical dump: one canonical EJSON line per document in `_id` order, one file per collection, plus each collection's indexes and options, plus `manifest.json` (counts and SHA-256 per collection). |
| `backend/scripts/restore.js` (`npm run restore -- --uri ... --from DIR`) | Restores into a new, **empty** database only (it refuses a database that has collections; there is no default URI). Verifies each file's checksum before writing, then recomputes counts, content checksums and index counts on the restored data. |
| `backend/scripts/backup-restore-check.js` (`npm run backup:check`) | The CI check: seeds synthetic data, backs up, restores into a fresh database, verifies integrity, checks that restoring over a non-empty database is refused, then runs `restore-smoke.js` against the restored copy. |
| `backend/scripts/restore-smoke.js` | Smoke queries through the app's own repositories: the user is found by email, the password hash still verifies, the active membership resolves with its organization, the tenant-scoped resume list returns the seeded resume, and every model's declared indexes match the restored collections (`diffIndexes` shows nothing to create or drop). |
| CI step "Backup and restore into an empty database (R4)" | Runs the check against the real MongoDB 7 replica set of the integration job. |

Local run on a developer machine (MongoDB 7.0.24, no Redis): 25 collections and 16 synthetic documents backed up and restored, integrity `ok`, 29 smoke checks passed. The CI run is the record of the check on the CI runner (SIMULATED data, CI runner, not production); see the PROGRESS_MASTER row for the run URL.

## Targets (not measured)

| | Target | Status |
|---|---|---|
| RPO (data you can lose) | 24 hours with a nightly backup; 5 minutes only with Atlas continuous (point-in-time) backup | **Target, not measured.** No scheduled backup is configured in this repository. |
| RTO (time to restore service) | 60 minutes for the database size expected in the first year | **Target; one size measured.** On 26 Dec 2026 a database of 200,000 synthetic documents (60 MB) was backed up in 6.1 s and restored and verified in 16.4 s (docs/evidence/restore-timing-2026-12-26.json, `backend/scripts/restore-timing.js`), on one machine. How the time grows with size, and the time to get a new database server, were not measured. The check restores 16 synthetic documents; it says nothing about restore time at real size. |

## Limits

- The dump is a logical copy taken while the database may be written to; it is not a point-in-time snapshot. For production use Atlas snapshots or continuous backup (docs/RUNBOOK.md "Restore from a backup") and treat these scripts as the portable, verifiable second copy and the CI proof that a restore yields a usable database.
- Redis (cache, queues, rate limits) is not backed up. Queued jobs are recovered from MongoDB by the sweeper after a restore.
- Backups contain personal data: store them encrypted with the same retention as the database (docs/DATA_LIFECYCLE.md). A user's deletion does not purge existing backups.
- Not covered: sharded clusters, views, time-series collections, GridFS-style chunk consistency beyond the plain collections the app uses.
