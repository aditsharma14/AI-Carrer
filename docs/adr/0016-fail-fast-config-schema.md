# 0016. Every environment variable is declared in one schema, and a bad deployment refuses to boot

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task R1)

## Context

A misconfigured deployment (a placeholder secret, a missing URL, a typo in a number) used to start and misbehave under traffic.

## Decision

One schema (`backend/src/config/envSchema.js`) declares every variable with a type, range or enum, marks production-required ones, rejects placeholder and short secrets in production, and `env.js` validates at startup, listing every problem at once. A test scans `src/` and fails on any `process.env.X` not in the schema.

## Consequences

A new variable costs one line in the schema. A scan cannot see variables read through an injected env object: that gap was found by `docsAsTests.test.js` (`MASK_PROTECTED_ATTRIBUTES`) and fixed.

## Enforced by

- Commit: `ecdfb87`
- Tests: `backend/test/envSchema.test.js`, `backend/test/docsAsTests.test.js`
- CI run: [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138)

## Revisit when

when a variable needs a rule the schema cannot express (cross-variable rules are coded by hand today).
