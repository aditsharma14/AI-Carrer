# 0025. Every mutating route writes an audit event, and usage metrics carry a bounded tenant label

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task R7)

## Context

Mutations without an audit trail, and cost with no owner, are invisible.

## Decision

A route-coverage test fails when a mutating route has no audit event (sign-up had none and now has `auth.signup`); per-tenant request, AI token and cost metrics cap the label at 50 tenants (the rest are `other`); worker work carries its tenant since task 0.

## Consequences

The 50-tenant cap trades detail for bounded metric cardinality. Retention limits for the audit log are an owner decision.

## Enforced by

- Commit: `3738b0e, 756b4f4`
- Tests: `backend/test/auditCoverage.test.js`, `backend/test/tenantMetrics.test.js`, `backend/test/workerTenantAttribution.test.js`
- CI run: [49264799024](https://github.com/aditsharma14/AI-Carrer/actions/runs/49264799024)

## Revisit when

if tenants outgrow the cap.
