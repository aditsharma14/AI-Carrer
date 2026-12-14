# 0019. Per-organization AI quota, in-flight bulkhead and queue fairness against a noisy neighbour

Status: Accepted   ·   Date: 2026-12-14 (written back after the work; task S1)

## Context

One organization could take most of the shared model capacity or flood the queue.

## Decision

A per-minute AI quota and an in-flight limit per organization on the AI routes (429 `ORG_QUOTA_EXCEEDED` / `ORG_BUSY`), and a per-organization budget in the queue (process-local state, no extra Redis round trip).

## Consequences

The in-flight limit is per API process, so the cluster ceiling is the limit times instances; the defaults are placeholders until real traffic exists (needs-owner).

## Enforced by

- Commit: `4f525cd, ee03c77`
- Tests: `backend/test/orgFairShare.test.js`, `backend/test/queueFairness.test.js`
- CI run: [49088324963](https://github.com/aditsharma14/AI-Carrer/actions/runs/49088324963)

## Revisit when

when real per-tenant traffic replaces the placeholder defaults.
