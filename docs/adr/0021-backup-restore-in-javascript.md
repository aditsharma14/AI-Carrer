# 0021. Backup and restore in plain JavaScript with verification, restore-tested in CI

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task R4)

## Context

A backup nobody restores is a hope. The scripts needed no external dump tool to install.

## Decision

`backend/scripts/backup.js` and `restore.js` (restore only into an empty target; checksum, document count and index verification) and `restore-smoke.js` (29 queries through the app repositories); CI restores a backup of seed data and runs the smoke queries.

## Consequences

RPO and RTO are targets, not measurements; the backup schedule is an owner decision. Large datasets would need a streaming dump tool.

## Enforced by

- Commit: `fcb218c`
- Tests: `backend/test/backupLib.test.js`, `backend/scripts/restore-smoke.js`
- CI run: [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138)

## Revisit when

when the data no longer fits a script-based dump.
