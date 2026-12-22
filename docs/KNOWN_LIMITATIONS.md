# Known limitations

Things the system does today that a user or an operator may not expect, each with the reason, the risk and a workaround. They were found by the operations drills ([DRILLS.md](DRILLS.md)); the other open findings are in [TECHNICAL_DEBT.md](TECHNICAL_DEBT.md) and [RISK_REGISTER.md](RISK_REGISTER.md).

## 1. Rotating the JWT secrets signs everyone out

- **What happens.** After `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` are replaced, every old access token and every old refresh cookie is refused (401); a fresh sign-in works. Measured in drill 3: the API was ready 2,670 ms after the restart with new secrets, the old access token and the old refresh cookie both got 401, and a new sign-in got 200 (`docs/evidence/drill-secret-rotation-2026-12-21.json`).
- **Reason.** Each secret is a single value. There is no second "previous" secret that is still accepted for verification, so there is no overlap period.
- **Risk.** Every signed-in user loses their session at the moment the new API starts, and any unsaved work in an open page fails on its next request. A routine rotation therefore costs every user a sign-in. Not tested: rotation across several API instances (all of them must have the new value before traffic returns, or users flip between signed in and out).
- **Workaround.** Rotate only when a secret may have leaked (then signing everyone out is the point), at a quiet time, and tell users first. Do not rotate on a calendar until an overlap is built. Steps: [RUNBOOK.md](RUNBOOK.md) "Rotate the JWT secrets".

## 2. Requests hang for about 8 seconds during a MongoDB election

- **What happens.** When the replica-set primary steps down, requests wait for the new primary instead of failing. Measured in drill 5: 195 requests, 0 failed; the slowest request before the step-down took 85 ms, the slowest after it **8,135 ms** (`docs/evidence/drill-mongo-stepdown-2026-12-21.json`).
- **Reason.** The MongoDB driver retries reads and writes once and waits up to its server-selection timeout (30 s by default) for a primary, which hides a short election from the caller. The browser client sets no request timeout of its own (`frontend/src/shared/api/axiosClient.js`).
- **Risk.** For a short election the user sees a slow page, not an error. For a long one the wait can reach 30 s before an error is returned, and requests queue up in the API meanwhile. The 8 s figure is one drill on one local replica set, not a bound.
- **Workaround.** If a hang costs more than a retry, set `serverSelectionTimeoutMS` lower in `MONGODB_URI` (for example `?serverSelectionTimeoutMS=5000`); pages already have an error state with a retry. On Atlas, schedule maintenance (which triggers elections) outside peak hours.

## 3. Crash recovery of a running job takes about 10 minutes with the default lease

- **What happens.** If a worker dies while it holds a job, the row stays `processing` until its lease runs out (`AI_JOB_LEASE_MS`, default 10 minutes). The sweeper (every `QUEUE_SWEEP_INTERVAL_MS`, default 60 s) then sets it back to `queued` and enqueues it again, so a lost job comes back about 10 minutes plus one sweep after it was last updated. Before the sweeper fix, such jobs stayed `processing` forever (drill 4, before and after runs in `docs/evidence/drill-worker-kill-*`). With a 20 s lease and a 5 s sweep the five killed jobs were all `done` after about 66 s in three runs; that is a measurement of the whole path, not of the 10-minute default.
- **Reason.** A lease must be longer than the longest legitimate job. If it were shorter, the sweeper would take a job from a worker that is still running it and the work would run twice (two paid AI calls, a duplicated result).
- **Risk.** A user whose job was on the crashed worker waits about 10 minutes for it, and the job's work (an LLM call) is repeated. A crash between "result computed" and "result saved" repeats the work, so handlers must stay idempotent.
- **What the user sees.** The job reads as still in progress for the whole window, then as queued, then as done. `useAiAction` polls `/ai-jobs/:jobId` every 1.5 s with no give-up time and treats only a terminal `failed` as a failure; the resume list polls every 3 s while a resume is `processing`. Checked by `frontend/src/shared/hooks/useAiAction.longWindow.test.jsx`, which keeps a job `processing` for 10.5 minutes and `queued` until minute 12 and asserts the page is still in progress, with no error and no result, at minutes 1, 5, 9, 10 and 11, and shows the result when it completes. There is no "this is taking longer than usual" message.
- **Workaround.** Lower `AI_JOB_LEASE_MS` only to above the longest job you expect (a parse of a large file plus provider retries), and keep the sweep interval at or below a minute. Runbook: [RUNBOOK.md](RUNBOOK.md) "A worker died and jobs stay processing".
