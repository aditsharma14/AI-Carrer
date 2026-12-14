# 0022. Quality gates are ratchets: a number may move one way only

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task TD, R5, R16, R20)

## Context

A fixed threshold is either too loose to bite or so strict it is switched off; a number that can silently rise is a decay.

## Decision

Technical debt IDs, lockfile hash gaps, strict type errors per file, circular requires, complex functions, advisories, route coverage and bundle size each have a committed baseline; a rise fails CI, and a fall fails until the baseline is lowered, so progress is locked in.

## Consequences

Every ratchet is another file to keep in step. The baselines are not goals: they are today's measured state.

## Enforced by

- Commit: `06625bb, f9863a8, 2984119`
- Tests: `backend/test/debtRatchet.test.js`, `backend/test/supplyChain.test.js`, `backend/test/typecheckRatchet.test.js`, `backend/test/codeHealth.test.js`
- CI run: [49277533824](https://github.com/aditsharma14/AI-Carrer/actions/runs/49277533824)

## Revisit when

if a ratchet starts producing noise (a flaky measurement) rather than signal.
