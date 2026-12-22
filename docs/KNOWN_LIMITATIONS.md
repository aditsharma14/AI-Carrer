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

- **What happens.** A worker renews its job's lease with a heartbeat while the handler runs (`AI_JOB_HEARTBEAT_MS`, default a third of the lease; [ADR 0034](adr/0034-a-heartbeat-renews-the-job-lease-and-every-claim-has-its-own-token.md)), so a slow job is not taken over while its worker is alive. If the worker DIES, the heartbeat stops and the row stays `processing` until the lease runs out (`AI_JOB_LEASE_MS`, default 10 minutes). The sweeper (every `QUEUE_SWEEP_INTERVAL_MS`, default 60 s) then sets it back to `queued` and enqueues it again, so a lost job comes back about 10 minutes plus one sweep after its last heartbeat, and then the time BullMQ needs to hand it out. A reclaimed row whose BullMQ job had already finished waits for the stale-queued pass instead (`QUEUE_SWEEP_AGE_MS`, default 5 minutes, at worst). A job whose worker is lost `AI_JOB_MAX_RECLAIMS` times (default 3; a count since the job was created or last replayed, not a streak) stops at `failed_needs_review`, and its job type's cleanup runs once (a stopped resume parse leaves the Resume `failed_needs_review` and its file deleted). The server refuses to start if `AI_JOB_HEARTBEAT_MS` is more than a third of `AI_JOB_LEASE_MS`. With a 20 s lease and a 5 s sweep, the drill saw a killed job back in `queued` about 23 s after the replacement worker started and all jobs `done` about 63 s after it (`docs/evidence/drill-worker-kill-round-1-m3.json`); that is a measurement of the whole path, not of the 10-minute default.
- **Reason.** A lease must be longer than the longest time a LIVE worker can go without renewing it (a blocked event loop, a stalled network to MongoDB). If it were shorter, the sweeper would take a job from a worker that is still running it. The heartbeat makes that a matter of seconds rather than of the longest job; the default was left at 10 minutes because there is no measurement to choose another number.
- **Risk.** A user whose job was on the crashed worker waits about 10 minutes for it, and the job's work (an LLM call) is repeated. A crash between "result computed" and "result saved" repeats the work, so handlers must stay idempotent. A handler is not interrupted when its claim is lost; its result is refused at the write.
- **What the user sees.** The job reads as still in progress for the whole window, then as queued, then as done. `useAiAction` polls `/ai-jobs/:jobId` every 1.5 s with no give-up time and treats only a terminal `failed` as a failure; the resume list polls every 3 s while a resume is `processing`. Checked by `frontend/src/shared/hooks/useAiAction.longWindow.test.jsx`, which keeps a job `processing` for 10.5 minutes and `queued` until minute 12 and asserts the page is still in progress, with no error and no result, at minutes 1, 5, 9, 10 and 11, and shows the result when it completes. There is no "this is taking longer than usual" message.
- **Workaround.** Lower `AI_JOB_LEASE_MS` (the heartbeat keeps a live worker's jobs safe), keep the sweep interval at or below a minute, and keep the lease well above the heartbeat interval. Runbook: [RUNBOOK.md](RUNBOOK.md) "A worker died and jobs stay processing".

## 4. The prompt-injection scanner misses most paraphrased attacks

- **What happens.** On 30 attacks written by an independent auditor without reading the rules, the scanner detected **5 of 30** and falsely flagged 3 of 30 benign sentences (`docs/audit/round-1/D-injection.txt`). The scanner was then changed for general causes only (whitespace and newlines, HTML entities, look-alike letters, split words, false positives) and was **not re-measured on that set**, because the set is now known; the blind result stays 5 of 30 until someone who has not seen the rules writes another. Languages outside the five covered, and paraphrases with no listed phrase, are not detected. A sentence framed as a discussion of attacks can be let through by the exemption that keeps such text from being flagged.
- **Reason.** A phrase scanner cannot cover free-form language; it is a tripwire that makes the obvious attack fail and leaves a trace in the log, not the defence.
- **Risk.** A resume can steer the model that reads it. What that can change is limited by the layers behind the scanner, pinned in `backend/test/obedientModel.test.js` and listed in [PROMPT_INJECTION_MEASUREMENT.md](PROMPT_INJECTION_MEASUREMENT.md): it cannot change a deterministic score, run a write tool without a human approval, act as another user or organization, or call a tool its role lacks; it can write its own prose into a summary or explanation, keep skills the attacker wrote into the resume, raise a keyword-based score by stuffing keywords, and reveal its prompt (which holds no secrets).
- **Workaround.** Treat model-written text as untrusted; read the AI explanation, not only the score; keep write tools behind approval.

## 5. Masking is a heuristic, and parsing sends the name

- **What happens.** Names, years, emails, profile links, phone numbers and street addresses are replaced by placeholders where a score or match is computed and, for contact details, before text goes to a provider that does not need them. A resume parser needs the whole text, so **parsing sends the name and the years unmasked**. An independent probe found items surviving in every category (phone 6 of 6 and address 6 of 6 before those maskers existed; name 18 of 57; email 4 of 22; year 10 of 43; url 4 of 6, `docs/audit/round-1/E-masking.txt`). That probe was not re-run after the phone and address maskers were added.
- **Reason.** Free text has no field boundaries; a rule that masked more would damage skills and employers.
- **Risk.** A name or contact detail in an unusual format reaches the provider. Chunks stored before the change keep their old text until the resume is re-chunked.
- **Workaround.** Run parsing on a model you operate (`AI_PROVIDER` with a local model) if sending a name to a hosted provider is not acceptable. The table of what leaves is [PRIVACY_FLOWS.md](PRIVACY_FLOWS.md).

## 6. The secret scan result depends on the gitleaks version

- **What happens.** The documents say 0 leaks after fingerprinting. That is true for the version the workflow pins (8.21.2). With a newer image the audit found 1 finding: a synthetic password in `ci.yml` (`docs/audit/round-1/F-gitleaks.txt`).
- **Reason.** The finding is a synthetic password written into the fuzz job of `ci.yml` (the signup request of a throwaway test account); the pinned version does not flag it and a newer rule set does. Why they differ was not investigated.
- **Risk.** None for secrets (the value is synthetic); the "0 leaks" claim does not carry over to other versions.
- **Workaround.** Run the pinned version. When the pin is raised, review any new finding and fingerprint it only if it is synthetic.

## 7. Local test runs are flaky, and merged coverage cannot be reproduced locally

- **What happens.** On a Windows machine the backend suite often fails to start files with `Cannot read properties of undefined (reading 'config')` or `Vitest failed to find the current suite` (FLAKE-2 in TECHNICAL_DEBT.md); waiting and re-running, or `--pool=vmForks`, works for most files. CI has never shown it. The merged unit-plus-integration coverage numbers therefore come from CI, not from a local run.
- **Reason.** The cause was not found (TECHNICAL_DEBT.md, FLAKE-2: it started and stopped by itself, and the obvious suspects were ruled out by test).
- **Risk.** A local red run can be a false alarm, and a contributor cannot confirm the merged coverage figure before pushing.
- **Workaround.** Re-run the single file; read the coverage from the CI artifact.

## 8. Visual baselines match only the Linux CI image

- **What happens.** 22 of the 24 screenshot baselines fail on any other operating system (`docs/FRONTEND.md`, "Updating the screenshot baselines").
- **Reason.** Font rendering differs between platforms; the baselines were taken in the Playwright Linux image.
- **Risk.** A Windows or macOS contributor cannot run the visual suite green, and a visual change needs a Docker run to refresh the baselines.
- **Workaround.** Run the suite in the Playwright container (the steps are in FRONTEND.md), or leave it to CI.

## 9. The landing page's sample cards use small text

- **What happens.** The "Interview Score 92%" card label and the "Illustration with sample data" line under the previews are set in `text-xs` (12 px).
- **Reason.** Making them larger changes the `landing` screenshot baseline, which can only be regenerated in the Linux image (limitation 8); it was not done in this round.
- **Risk.** Small text for the one line that tells a reader the numbers are samples.
- **Workaround.** None needed for correctness; the label is present and the cards are marked as illustration.

## 10. A stale resume parse can fail a Resume that has a parsed version

- **What happens.** A resume-parse handler deletes the uploaded file after it has stored the parsed version. If its claim was taken over meanwhile (a stalled worker, see limitation 3), a newer claim that has not yet loaded the file finds it gone, ends in an unrecoverable error, and marks the Resume failed although a version exists. A handler cannot be cancelled, so the stale one runs to its end ([ADR 0034](adr/0034-a-heartbeat-renews-the-job-lease-and-every-claim-has-its-own-token.md), "Found in review").
- **Reason.** The window is the time between the newer claim's version lookup and its file load, and it needs a lease that ran out under a living worker. Closing it means moving the file delete into the job's `onDone`, guarded by the claim token, which is a change to the parse flow that was not made in this round.
- **Risk.** A Resume shown as `failed_needs_review` with a parsed version in the database; no data is lost or shown to another tenant.
- **Workaround.** Upload the resume again, or replay the job from the dead-letter view. Keep `AI_JOB_LEASE_MS` well above the longest stall of a worker.

## 11. If the sweeper dies right after it stops a job, the job type's cleanup never runs

- **What happens.** To stop a job that was lost too often, the sweeper first sets the row to `failed_needs_review` (one compare-and-set, so only one sweeper wins) and then runs the job type's cleanup. If that sweeper process dies between the two, the row is already stopped and nobody runs the cleanup again: a stopped resume parse leaves its Resume `processing` and its file in storage.
- **Reason.** A fix needs a durable "cleanup pending" mark on the row and a pass that finds such rows, which is a schema change plus a new sweep. Running the cleanup before the compare-and-set is not safe: the sweeper that loses the compare-and-set, or a worker that is still alive, would have deleted the file and failed the Resume of a job that goes on running. Not small enough to do safely in this round.
- **Risk.** A Resume stuck in `processing` for a job that is shown as `failed_needs_review`; the window is the few statements between two awaits in one process, so it needs a kill at that moment.
- **Workaround.** Replay the job from the dead-letter view (`queue/replay.js`): it runs again and either parses the resume or ends in the same stop, which runs the cleanup. Or upload the resume again.
