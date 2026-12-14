# 0018. One composable resilience layer: timeout, jittered retry, bulkhead, circuit breaker

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task S-series)

## Context

Each outbound call (AI providers, SMTP) hand-rolled its own timeout and retry, and a dead dependency held worker slots.

## Decision

`backend/src/lib/resilience.js` composes a timeout (with abort), retry with full jitter and an exponential cap, a bulkhead and the breaker; the mailer and the AI calls adopt it. A failure that is the caller's fault (a 4xx) does not count against the breaker.

## Consequences

Retries multiply load on a struggling dependency: the budget is small and jittered. The breaker is per process.

## Enforced by

- Commit: `d57f283, 50364e0`
- Tests: `backend/test/resilience.test.js`, `backend/test/mailerResilience.test.js`, `backend/test/aiFallback.test.js`
- CI run: [48654617749](https://github.com/aditsharma14/AI-Carrer/actions/runs/48654617749)

## Revisit when

if a shared (cross-instance) breaker is needed.
