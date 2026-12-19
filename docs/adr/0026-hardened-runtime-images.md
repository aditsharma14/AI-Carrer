# 0026. Runtime images are distroless (Node) or Alpine (Python), and every image must scan at zero HIGH and CRITICAL

Status: Accepted   ·   Date: 2026-12-19

## Context

The first Trivy scan of the images we build found HIGH and CRITICAL findings with no upstream fix in the Debian base (`docs/evidence/security/trivy-before-*`). A base image with a shell, a package manager and libraries the app never calls is attack surface we carry for nothing.

## Decision

The api, worker and single-container images run on `gcr.io/distroless/nodejs22-debian13:nonroot` (no shell, no package manager, user 65532); dependencies are installed in a `node:22-trixie-slim` build stage. The AI service runs on `python:3.13-alpine` with `apk upgrade` and pip removed from the runtime environment (user 10001). The web image adds `apk upgrade`. The `Security` workflow builds all four images and fails on any HIGH or CRITICAL finding; the third-party database images (mongo, redis) are reported but do not gate, because we cannot patch them (technical debt SEC-A2).

## Consequences

There is no shell in the Node images, so health checks use exec-form `node -e`, and CI steps that used `sh` or `id` inside those images call `node -e` instead. Debugging a running container needs a debug image or `kubectl debug`-style tooling, not `exec sh`.

## Enforced by

- Commit subject: "security: every image we build scans at 0 HIGH and 0 CRITICAL in Trivy"
- Workflow: `.github/workflows/security.yml` (jobs `trivy`, `gitleaks`, `pip-audit`, `npm-audit`)
- Evidence: `docs/evidence/security/` (trivy before and after, per image)

## Revisit when

a distroless tag for the next Node LTS lags more than a month, or a debugging need appears that the exec-form checks cannot meet.
