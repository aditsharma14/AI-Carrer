# 0024. A release is verified before it is published, and staging runs in CI

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task R6, R8)

## Context

A tag that publishes without proof (green CI on that commit, a booting stack, a reversible migration) ships a gamble.

## Decision

`release.yml` verifies green CI on the same commit, boots the compose stack and round-trips a migration before it builds and publishes; `staging.yml` builds the release Dockerfiles, runs the E2E tests and a 60 second load test that asserts the SLOs.

## Consequences

The release workflow has never been run on a tag (needs-owner). Staging numbers are CI-runner numbers (SIMULATED), not production.

## Enforced by

- Commit: `0cd6172, c70447e`
- Tests: `backend/test/releaseTools.test.js`, `backend/test/stagingSlo.test.js`
- CI run: [49268549752](https://github.com/aditsharma14/AI-Carrer/actions/runs/49268549752)

## Revisit when

after the first real release and a real deployment.
