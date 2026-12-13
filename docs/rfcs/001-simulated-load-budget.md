# RFC 001: Per-key budgets for simulated load

Status: Accepted for the game-day harness only · Date: 2026-12-13 · Evidence: runs [49008993420](https://github.com/aditsharma14/AI-Carrer/actions/runs/49008993420) and [49074494827](https://github.com/aditsharma14/AI-Carrer/actions/runs/49074494827)

## Context

Run 49008993420 produced eight `429` responses on `GET /api/v1/resumes`. The timeline showed the harness had issued about 136 general-tier requests per tenant/user key in under a minute, above the API limit of 120. The requests occurred in the owner-approved fault-recovery window; they were a harness budgeting error, not evidence that recovery failed.

## Options

1. Raise the production limiter for tests. This would weaken the test's fidelity to the configured API policy.
2. Ignore `429` responses in the game-day gate. This would hide rejected requests and make the result success-shaped.
3. Keep the product limit unchanged and budget synthetic calls per tenant/user key, separating read and job traffic when needed. This preserves realistic rejection behavior and is chosen.

## Decision

The harness plans no more than 100 general-tier requests per key per 60 seconds. It paces steady and post-recovery reads at 1.2-second intervals, retains the 20-read Mongo burst, polls jobs at 2 seconds or slower, and uses separate synthetic users for load reads and job work. It collects 20 post-recovery reads per user after every recovery window has ended, giving at least 40 eligible outside-fault samples. Planned per-key budgets are 96 requests for the load user and 88 for the job user. It records every `429` separately and fails on any `429` outside an injected fault or its 30-second recovery window. The 2% outside-window error target and the production 120/minute limit are unchanged.

The per-key budgets and outside-fault sample floor are checked by `backend/test/gamedayMeasurements.test.js`; run 49074494827 recorded zero `429` responses after the original request-budget change. That run had only 10 eligible outside-fault reads; the additional 40-read post-recovery sample has not yet been measured in a later game-day run.

## Consequences

The simulated traffic remains below the production general-tier ceiling with headroom, while the tests still expose unexpected limiter rejections. Adding harness requests requires updating the calculated budget and keeping the regression test green. These are synthetic user keys; this is not a production capacity measurement.

## Revisit when

The product general-tier limit or the test workload changes. Any new budget must retain an explicit ceiling below the production limit and must not convert `429` into success.
