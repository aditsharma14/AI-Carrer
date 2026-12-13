# RFC 002: Fault windows include the recovery interval

Status: Accepted by the owner on 2026-12-12; recorded 2026-12-13 · Evidence: timeline from run [49008993420](https://github.com/aditsharma14/AI-Carrer/actions/runs/49008993420)

## Context

The owner set a 30-second recovery target for each injected fault. The eight rate-limit responses in run 49008993420 occurred 9.895–14.822 seconds after the queue fault ended: outside the raw injection interval, but inside the required recovery interval. Treating them as ordinary steady-state errors conflated recovery with steady state.

## Options

1. Keep raw injection intervals only. This classifies recovery traffic as steady state despite the separate 30-second recovery target.
2. Include 30 seconds after each fault ends in its measurement window, and retain the existing 2% error limit outside all such windows. This aligns classification with the owner's target and is chosen.
3. Ignore all errors during the full 60-second run. This would discard useful evidence and is rejected.

## Decision

For the game-day error-rate and outside-window read-p95 measurements, the fault window includes the fault itself and the 30 seconds after the fault ends. The 2% error-rate and 1,500 ms p95 targets remain unchanged for samples outside those windows. The separate recovery check still requires recovery within 30 seconds. HTTP 429 responses are retained and counted separately; any 429 outside an effective fault/recovery window fails the run.

## Consequences

Fault windows can overlap and may leave a small steady-state sample set in a short game day. Reports must show request counts as well as rates, and a run with no eligible outside-window samples remains a failure rather than passing vacuously. This is an owner-approved simulated measurement policy, not a production SLO.

## Revisit when

The owner changes the recovery target or defines a different measurement policy. Do not extend the interval to make a failing result pass.
