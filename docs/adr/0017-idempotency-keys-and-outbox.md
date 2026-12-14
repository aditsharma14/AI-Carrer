# 0017. Idempotency keys for retried writes and a transactional outbox for follow-up work

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task 13)

## Context

A client that retries a POST, or a crash between a committed write and its notification, created duplicates or lost the follow-up.

## Decision

`Idempotency-Key` on job create and apply (same key and body returns the first result; a different body is 422; a request still running is 409); the apply writes the application, the counter and an outbox row in one transaction, and a relay delivers the outbox row at least once with idempotent handlers.

## Consequences

At-least-once, not exactly-once: handlers must be idempotent. The keys and outbox rows are personal data and are in the account-deletion inventory.

## Enforced by

- Commit: `40eaeb5`
- Tests: `backend/test/integration/idempotencyOutbox.test.js`, `backend/test/idempotencyOutboxFlight.test.js`
- CI run: [48645902049](https://github.com/aditsharma14/AI-Carrer/actions/runs/48645902049)

## Revisit when

if a second consumer of the outbox needs ordering guarantees.
