# 0020. Alert rules and SLO targets are code, generated and drift-tested, with a runbook entry each

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task 14)

## Context

Alerts defined by hand in a dashboard drift from the metrics the code exports and from the runbook.

## Decision

`ops/alerts/alerts.js` is the source; a generator writes the rule YAML and a test fails on drift, on an alert whose metric is not exported, and on a missing runbook section. `docs/SLOS.md` holds proposed SLOs: targets, not measurements.

## Consequences

This repository does not wire the alerts to a real alerting service (owner decision); an external readiness probe is not set up.

## Enforced by

- Commit: `4fd20e8`
- Tests: `backend/test/alerts.test.js`, `backend/test/stagingSlo.test.js`
- CI run: [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138)

## Revisit when

when the first real deployment reports a number.
