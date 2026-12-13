# RFC 004: Keep simulated game-day evidence auditable

Status: Accepted for the simulated game day · Date: 2026-12-13 · Evidence: run [49008993420](https://github.com/aditsharma14/AI-Carrer/actions/runs/49008993420)

## Context

An aggregate error rate alone could not distinguish a resilience failure from a harness-generated rate-limit response. Run 49008993420 needed per-request timestamps, routes, status codes, messages, phases, and time since the last fault ended to diagnose the eight `429` responses.

## Options

1. Keep only the aggregate summary. This is small but cannot support the required fault/recovery classification.
2. Persist a bounded per-request timeline and summary JSON, upload the timeline on failure and results for each run, and classify both with the documented targets. This is chosen.
3. Infer request outcomes from logs after a failure. Logs do not reliably preserve the sample-to-fault relationship and are rejected as the only evidence source.

## Decision

Each simulated run writes a timestamp-ordered `backend/gameday-timeline.json` and a `backend/gameday-results.json`. The timeline records request route, method, status, error message, phase, elapsed time relative to load start, and seconds since the latest fault ended. The report includes total and outside-window 429 counts, read counts and p95s, fault recovery measurements, AI fallback outcome, and per-job results. The workflow retains the result report on every run and uploads the failure timeline.

## Consequences

The postmortem must cite run URLs and report measured sample counts. Simulated figures stay labeled as such and cannot be presented as production evidence. The artifact is a diagnostic trace, not a tracing system for production requests.

## Revisit when

The workflow changes its result schema or artifact-retention policy, or the report no longer answers a concrete diagnostic question.
