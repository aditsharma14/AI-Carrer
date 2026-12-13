# RFC 003: Preserve the Mongo slow-fault p95 gate

Status: Proposed investigation; acceptance target unchanged · Date: 2026-12-13 · Evidence: runs [49002603679](https://github.com/aditsharma14/AI-Carrer/actions/runs/49002603679) and [49074494827](https://github.com/aditsharma14/AI-Carrer/actions/runs/49074494827)

## Context

The owner-set simulated target is p95 no greater than the injected delay plus 1,500 ms, evaluated with at least 10 reads. Run 49002603679 failed at 4,050 ms over 12 samples against 2,500 ms; one read at `atMs=32,126` (2,125 ms after the fault marker) stalled at 4.05 seconds while the other 11 were 1,010–1,023 ms. Run 49074494827 failed at 4,050 ms over 21 samples against the same target. Its first-started burst read was `GET /api/v1/resumes` at `atMs=30,522`, 521 ms after the fault marker at 30,001 ms; the 20 concurrent burst reads took about 4.03–4.05 seconds. The rate-budget fix did not cause this failure: that run had zero 429s and an outside-window read p95 of 130 ms.

The application connection is created with `mongoose.connect(env.mongoUri)` and no options. No explicit server-selection, socket, heartbeat, or pool-checkout timeout in `backend/src` explains four seconds. The list endpoint issues one `find`; the artifacts do not establish that the latency is inherent to the driver or identify a different cause.

## Options

1. Raise the p95 target or discard the slow sample. This would change the owner-set target and hide the observed tail; rejected.
2. Keep the target and investigate the injected-fault behavior with per-read timing and database/connection-pool evidence before attributing a cause. This preserves the gate and is proposed.
3. Declare the game day green because all other checks passed. This would contradict the failing assertion; rejected.

## Proposal

Keep the injected-delay-plus-1,500 ms target and 10-sample floor unchanged. Preserve all in-window samples in p95. Treat 4,050 ms as a reproducible simulated gate failure, not threshold noise. The first burst read and the surrounding concurrent reads are recorded in GAMEDAY.md; the artifacts do not support claiming a driver-inherent cause. Any further investigation should distinguish injected blocking time from connection-pool or runner scheduling delay; it must not tune the threshold without a separate owner decision.

## Consequences

S7 remains without a green run. The available evidence establishes the measured latency and the failed gate, but not its lower-level cause. The harness now adds 40 post-recovery reads over two users to enforce the requested outside-fault sample size; that added sample has not yet been measured in a later run. No target change or claim of driver-inherent behavior is made.

## Revisit when

The owner authorizes a diagnostic scope or changes the acceptance policy after reviewing reproducible measurements.
