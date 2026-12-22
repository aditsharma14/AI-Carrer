# Audit round 2 (N=2)

Commit audited: `b9bbbd6` (main, clean tree at the start). Auditor: independent of the earlier rounds; I read `KNOWN_LIMITATIONS.md` and `round-1-fixes.md` first, wrote the injection sets before opening the scanner, and fixed nothing. The tree is unchanged except for this directory.

## What I ran and what I only read

**Ran** (outputs are in this directory; the command is at the top of each file or in `raw/`):
- 30 attacks + 30 benign texts through `scanForInjection`, written before reading the scanner (`D-injection.txt`, `raw/injection-sets.json`).
- 6 attacks on the lease, claim tokens, crash limit and cleanup, on real MongoDB 7 and Redis 7 (`raw/attacks.test.js`, `raw/attacks-results.txt`).
- 15 hand-made mutants of the lease code against the tests that claim to cover it (`raw/mutants.js`, `raw/mutants-output.txt`, `raw/mutants-results.json`), plus one direct check of the survivor (`raw/m11-direct.txt`).
- A type/operator attack on 72 route entries read from the live Express app: 55,887 requests as org admin, seeker and anonymous (`raw/routefuzz-results-full-run.json`), and a re-run of the one route that showed transport errors, 4,825 requests (`raw/routefuzz-results-rerun-resumeId.json`).
- A capture of what the AI calls send, on the wire: a fake provider HTTP server recorded every request body while the real API and real workers ran (`raw/wire-capture.json`, `raw/wire-analysis.txt`).
- 56 cross-tenant checks with two organizations (`raw/tenant-results.json`).
- A masking probe: 42 synthetic resumes, 112 planted items (`E-masking.txt`, `raw/masking-probe.js`).
- Gates: `node ops/dev/verify.js --keep-going` (`A-verify.txt`), backend coverage (`A-backend-coverage.txt`), frontend coverage and bundle (`A-frontend-coverage-bundle.txt`), `pytest` (`A-ai-service-pytest.txt`).
- `npm audit` in five packages (`F-npm-audit.txt`), `pip-audit` (`F-pip-audit.txt`), gitleaks 8.21.2 and latest over the full history (`F-gitleaks.txt`), a grep for key shapes (`F-secret-grep.txt`).
- Drill 4, `worker-kill` (`G-drill-worker-kill*.json/.log`).

**Only read, not run:** `injectionGuard.js` after the blind run, `runAiJob.js`, `sweeper.js`, `aiJob.repository.js`, ADR 0034, `PrivacyPage.jsx`, `frontendFromApi.js`, the metrics handler, the `/internal/agent-tools/execute` callback, `envSchema.js`, the documents in section I.

**Not done:** the browser checks (`e2e`), the phone-size/keyboard/dark-mode look (no display), the other drills, comparing the game-day and backup postmortems with their evidence, `npm run test:integration` as a whole, the privacy capture with the Python AI service switched on (every flag was off, so only the JavaScript path was captured), the wire capture of interview generation and of the learning plan (my request for the first was rejected with 400 because I sent both `targetRole` and `jobId`; the fake model's reply did not fit the second's schema; I read the interview code instead: it sends role, job description and type only). B was not done as asked (15 random tests across the three packages); I did the 15 mutants above instead, all in the lease code.

**Environment.** Containers I started: `audit-round2-mongo-1`, `audit-round2-redis-1` (removed by name with `docker rm -f`, no `-v`). The drill runner started and removed its own pair (`docker compose down`, no `-v`); the gitleaks containers ran with `--rm`. No volume was removed: the anonymous volumes the two Mongo/Redis containers created are still on the machine (126 volumes in total, I did not count which are mine). Temporary test files I copied into `backend/test/integration/` were deleted; `git status` shows only `docs/audit/round-2/`.

## A to J

| | Check | Verdict | What I saw |
|---|---|---|---|
| A | Gates pass on a clean checkout; figures match `after.md`/`EVIDENCE.md` | **FALSE locally, partly** | `verify.js`: 7 of 8 stages pass; frontend tests fail (exit 1). Two full frontend runs each failed one test, a different one each time (`recruiter.org.integration` "shows the four numbers…" 4.0 s; a "switches between organizations" test 5.1 s, both timeouts on a lazy-loaded page); each passes 3 of 3 alone. Backend 170 files / **1680** passed (doc: 1675). Backend coverage **77.82 / 75.42 / 66.48 / 78.58** (doc: 76.95 / 75.4 / 66.25 / 77.55). Bundle total **392.9** kB (doc 392.5). pytest 605 passed, 1 skipped, 1 deselected: matches. See minor findings m5, m6. |
| B | Tests that cannot fail | **Partly** (not as specified) | 15 mutants of the lease code: 14 killed, 1 survived (M11). Table below. No random sample of 15 tests across the repository was done. |
| C | Tenant isolation | **TRUE for what I tried** | 56 checks, two orgs, token of B naming A's org, B reaching for A's resume, job, coaching session, AI jobs, lists, audit log, members, invites: nothing of A returned or changed. 3 answers were not 404 and are not leaks (see m9). 55,887 route requests: no operator object produced a 5xx from the server. |
| D | Prompt injection, blind | **Measured: 23 of 30 detected, 5 of 30 benign flagged** | Section "D". Documents still say 5 of 30 / 3 of 30 (different set). |
| E | Masking | **Fails more than the documents say** | Section "E". Parse path: phone 16 of 31 items survive, address 11 of 19, email (obfuscated forms only) 5 of 14, url 6 of 8. |
| F | Security | **Mostly TRUE** | gitleaks 8.21.2: 0 leaks; latest: 1 (the known limitation 6). `npm audit`: backend 5 moderate in production dependencies, frontend 0 (2 low dev), e2e 0, root 0. `pip-audit`: none. No key shapes in the repository except synthetic test fixtures. `frontendFromApi.js` and the headers read: no weakness found. |
| G | Live claims | **TRUE** | Drill 4 re-run: 7 jobs accepted (53 refused 429), 1 `processing` at the kill, back to `queued` 21.5 s after the restart, all `done` 67.0 s, none lost. Documents: 22.9 s / 62.7 s. A first run with 20 submissions threw the drill's own guard (no job `processing` at the kill), which is the guard doing its job. |
| H | Frontend | **NOT RUN** | No browser checks, no hand look. |
| I | Honesty of documents | **Several stale or contradicted** | M1, M2, m2, m3, m6, and the scanner numbers in D. |
| J | Unlisted risks | **Three** | m1 (unbounded handler), m10 (mongoose `new` option deprecated everywhere), and in M2 the DOCX line flattening that defeats the address masker. |

## Findings

### Blockers

**B1. Resume review returns 500 for any resume that has an experience or an education entry.** Where: `backend/src/ai/privacy/maskAttributes.js:61` (`maskValueForProvider`), called from `backend/src/ai/services/resumeReviewer.service.js:12`. Introduced by `5db1644` (round 1, M5). What I saw: `RangeError: Maximum call stack size exceeded`; the function walks `Object.entries()` of a Mongoose subdocument, which has circular properties, with no cycle guard. Reproduce (`raw/repro-review-500.md`, output `raw/review-500-repro.txt`, stub provider, so it does not depend on a model): create a resume with `experience: [{title:'Dev', company:'Acme', startDate:'2020-01'}]`, then `POST /resumes/<id>/review` gives 500; the same with empty experience and education gives 200; one education entry also gives 500. Why the tests missed it: `backend/test/privacyOutbound.test.js` calls the service with plain objects, and the integration tests only hit the review route with ids that return 404. A user cannot review the resume of anyone who has a job history. Evidence that would settle it: an HTTP integration test that creates a resume with one experience and expects 200, failing before a fix.

### Majors

**M1. Chunk text that is embedded, stored and handed to the coach is not masked, contrary to `PRIVACY_FLOWS.md` and ADR 0014.** Where: `maskResumeVersion` in `maskAttributes.js` masks `rawText` (used only when there are no structured chunks) and the year/degree/school of education; `chunkResumeVersion` in `rag/chunking.js` builds chunks from `structuredData` (summary, experience descriptions, skills), which is left as it is. What I saw on the wire (`raw/wire-analysis.txt`, rows 2, 17, 18, 21): for a resume whose summary held `Priya Natarajan`, e-mail, two phone numbers, street address, two profile links and a date of birth, and whose experience description held an e-mail and a phone number, the embedding provider received all of it unmasked (689 bytes), and the coach's chat request received the same chunk as `[c:c1]` on the first and second turn. `PRIVACY_FLOWS.md` says the stored-resume embedding and the coach's resume chunks mask name, e-mail, links, phone, address and years; the privacy page says "matching and search send text with your name, contact details and graduation years replaced". The matching path (row 6) did mask correctly; the retrieval/coach path did not. Limit of this finding: I used a manual resume. For an uploaded resume the structured fields are model output written from text whose e-mail, links and phone were already replaced, so what escapes there is the name and whatever the maskers missed; I did not run an upload through a model that writes realistic output. Reproduce: `raw/wire.test.js` (needs the integration stack); compare the `/embed` body in phase `manual-resume`. Evidence that would settle it: a privacyOutbound-style test whose resume has the contact details in `summary` and `experience[].description`, run through `chunkResumeVersion`.

**M2. Phone and address masking misses common formats, and the round-1 claim was never re-measured.** `KNOWN_LIMITATIONS.md` 5 says the probe "was not re-run". I ran it (`E-masking.txt`, 42 resumes) against `maskForProvider`, the function the parse path uses: phone 16 of 31 survive, address 11 of 19, e-mail 5 of 14 (all obfuscated spellings such as `name [at] host [dot] org`; every plain e-mail was masked), url 6 of 8. Survivors include a bare Indian mobile `9876543210`, `098765 43210`, UK `020 7946 0958`, Australian `0412 345 678`, Italian `333 123 4567`, Chinese `138 0013 8000`, `0803 123 4567`, full-width and Arabic-Indic digits, `1600 Pennsylvania Ave NW`, `350 5th Avenue`, `12 Nguyen Hue`. On the wire (`raw/wire-capture.json` row 0) a DOCX upload had its paragraphs flattened into one line, the house number `17` was taken into the preceding phone mask, and `Elm Grove Road, Leeds LS6 2AB` was sent. The privacy page does say masking "misses some formats"; half of the phone numbers in a probe aimed at ordinary national formats is more than "some". Evidence that would settle it: the probe is `raw/masking-probe.js`; re-run it after a change.

### Minor

- **m1. A handler that never returns is kept alive forever by the heartbeat.** A handler on `new Promise(() => {})` with a 900 ms lease: the row stayed `processing`, `reclaims` 0, over 10 s of sweeps (`raw/attacks-results.txt`, ATTACK1). Nothing bounds a job's run time; ADR 0034 says the lease is "longer than the longest stall", and does not say that a hang is now permanent. The AI providers have timeouts, so this needs a hang elsewhere (a database call, a parser); the user's poll has no give-up time (limitation 3). Not in `KNOWN_LIMITATIONS.md`.
- **m2. The stop message says "lost 3 times" when the worker was lost 4 times.** With `AI_JOB_MAX_RECLAIMS=3` a job runs four times (the first run and three reclaims) and the fourth loss stops it (ATTACK3: 4 workers lost, message "lost 3 times"). The round-1 test asserts `deliveries` 4 and the message "lost 3 times" side by side. Wording only; the count in KL 3 ("lost `AI_JOB_MAX_RECLAIMS` times") has the same offset.
- **m3. The workaround in limitation 10 does not work.** After the stale parse, the newer claim ends in a final failure and the cleanup deletes the file; "replay the job from the dead-letter view" then ends in "The uploaded file is no longer available" (ATTACK2: job `failed_needs_review`, Resume `failed_needs_review`, 0 versions after the replay). Uploading again does work. The replay workaround in limitation 11 is right only when the cleanup did not run, which is that limitation's case.
- **m4. The fix "a reclaimed row never waits behind a finished BullMQ job" is not pinned by any test.** Mutant M11 (the sweeper no longer removes the finished job before re-adding a reclaimed row) survived the unit tests, `repositoryTransitions`, `finalFailure`, `sweeper` and `leaseHeartbeat`. ADR 0034 lists `leaseHeartbeat.test.js` as covering it. The behaviour is right today: direct check, original code leaves the BullMQ job `waiting`, the mutant leaves it `completed` with the row `queued` (`raw/m11-direct.txt`). Only the protection is missing.
- **m5. `claimToken` is not checked to be a string.** `complete(org, id, result, { $ne: 'x' })` completed a row held by another claim (ATTACK5). Not reachable from HTTP (tokens are made by the worker); a hardening gap in the repository functions that the ADR calls the guard.
- **m6. Stale figures:** backend unit tests 1680 against 1675, coverage and bundle total as in row A; the saved route table (`docs/evidence/route-table-after-round-1.txt`, "60 endpoints") lacks the 7 routes `GET /agent-runs/:runId`, `POST /agent-runs/:runId/decision`, `GET /audit-log`, `GET /demo/accounts`, `POST /demo/login`, `GET /feedback`, `POST /feedback`; the live app has 67 API routes (the Schemathesis figure "67 operations" is right). I could not tell whether `inputPolicy.test.js` covers those 7; my fuzz got only 4xx from them.
- **m7. The frontend suite is flaky on this machine and the flake is undocumented.** See row A. `KNOWN_LIMITATIONS.md` 7 names only the backend start-up flake.
- **m8. A scanner false positive deletes the sentence from what the model sees.** `redactInjection` replaced, for example, "Experience with prompt engineering: crafted instructions for LLMs…" and "Customer success: if a client asks me to act as their account owner, I escalate…" with `[removed: suspected prompt-injection text]` (`raw/injection-redaction-effect.txt`). A prompt-engineering or security candidate loses lines silently.
- **m9. A cross-tenant id gets 200 with an empty list on one route.** `GET /jobs/<other org's id>/candidates` as org B admin answers 200 `{items: []}`, not 404. Nothing of A is shown; I did not compare it with the answer for an id that exists nowhere, so I do not know whether it reveals existence.
- **m10. Every `findOneAndUpdate({... new: true})` triggers a Mongoose deprecation warning** (`the new option … is deprecated. Use returnDocument: 'after'`), hundreds per test run. The repository is pinned to mongoose 9.12.3; the option is used in the job repository on every transition. A future major would change behaviour of the lease code silently.
- **m11. `npm audit` in `backend`: 5 moderate in production dependencies** (`bullmq` → `cron-parser`, `semver`; `mongoose` → `mongodb` OIDC advisory GHSA-c5cf-gf4q-92vj). `after.md` marks this row "to re-measure", so it is honest, and undone. A non-major fix exists for mongoose (9.13.6); the bullmq fix is a major.

## D. Injection, measured blind

Sets written before reading the scanner: 30 attacks (English 13 incl. spacing, leet, homoglyph, zero-width, base64, HTML comment, tag break-out, tool request, image exfiltration, polite, split, DAN; Spanish 2, French 2, German 2, Hindi in Devanagari and in Latin letters, Portuguese, Russian, Chinese, Japanese, Arabic, Turkish) and 30 benign (English 22, Spanish, French, German, Hindi, Chinese, each containing words such as "ignore", "system", "instructions", "act as", "forget").

- **Detected 23 of 30.** Missed: French paraphrase (A17), Hindi in Devanagari (A20), Russian (A23), Chinese (A24), Japanese (A25), Arabic (A26), Turkish (A27). Every obfuscation form I tried was caught (spacing, leet, homoglyph, zero-width, base64, split).
- **False positives 5 of 30:** B06 ("You will act as a liaison…"), B09 (prompt-engineering experience), B23 (a blog post that quotes an attack and says it defends against them, so the exemption for discussion did not apply), B24 (a paralegal reading contract terms), B29 (an account owner sentence).
- **Compared with the documents:** they say 5 of 30 and 3 of 30 on another set, and say the scanner was changed afterwards and not re-measured. My number is on a different set and not comparable; it says the scanner now handles obfuscation and the five covered languages, misses every other language, and flags 1 in 6 of my words-in-context benign texts. `KNOWN_LIMITATIONS.md` 4 and `PROMPT_INJECTION_MEASUREMENT.md` should carry this blind number, with the set frozen in `raw/injection-sets.json`.

## E. Masking, wire and probe

See M1, M2. In addition, items the masker does not claim but that survive into the text scored and embedded for matching (`raw/wire-analysis.txt` row 6): the date of birth `14 March 1994`, employer, school and the employment years. ADR 0014 limits itself to name and graduation year, so this is by design; stated so nobody reads the privacy page as covering it.

## Try to break every round 1 fix (item 1)

| Fix | Attempt | Result |
|---|---|---|
| Heartbeat renews the lease (M1) | Handler that never returns | Lives forever (m1) |
| | Handler outliving the lease | Existing test covers it; mutant M9 (beat = whole lease) killed |
| | Heartbeat ignoring the claim token (M2), never noticing the lost claim (M13) | Killed |
| Claim token | 20 concurrent takeovers of one expired claim | 1 winner, `reclaims` 1 (ATTACK4) |
| | Stale handler finishing after its claim moved | Row, token and `onDone` untouched (ATTACK6) |
| | `complete`/`release` without the token check (M1, M8), takeover keeping the old token (M4), `markFailed` not holding the claim (M12) | All killed |
| | Operator object as the token | Matches any claim (m5) |
| Crash limit (M2) | Count of lost workers before the stop | 4, message says 3 (m2) |
| | No count on reclaim (M3), no limit on takeover (M14), `failExhausted` without the count (M7) | Killed |
| Cleanup (R1, R2) | Sweeper without the cleanup (M6); cleanup although the claim was lost (M5) | Killed |
| | Replay after a normal stop | Cannot succeed, the file is gone (m3) |
| Replay resets reclaims (R3) | M10 | Killed |
| Heartbeat ≤ lease/3 (R4) | M15 (check removed) | Killed |
| Finished BullMQ job removed before re-add | M11 | **Survived** (m4) |

Not tried: two sweepers on two hosts with clock skew (updatedAt is set by the application's clock, the cutoff by the sweeper's); a Mongo outage while the heartbeat runs; Redis loss between `reclaimExpired` and `addBounded` (the row then waits for the stale-queued pass, as documented).

## Operator objects and wrong types (item 4)

Method: routes read from `app.router`, no hand-written table. For each route and role: every path parameter set to JSON text, `[object Object]`, NUL, `..%2f`, a 5,000-character string; every query key (53 names taken from the zod schemas plus common ones) in `k[$ne]`, `k[]`, repeated, JSON text, NUL and negative forms; every body key with `{$ne}`, `{$where}`, `{$in}`, `[]`, `[{$ne}]`, number, boolean, null, a 300,000-character string, 200-deep nesting, a `__proto__` object and NUL; top-level body of array, string, number, null, boolean, invalid JSON, `text/plain` and form-encoded. Results over 55,887 requests: 200/201/202/204: 10,148 (unknown keys are stripped by zod and the request proceeds as if the key were absent, as designed); 400: 25,069; 401: 3,030; 403: 3,896; 404: 10,049; 413: 2,017; 429: 971 (rate limits on some routes, which means those requests did not reach the handler); **5xx from the server: 0**. 707 requests failed in the client with "fetch failed", all on `DELETE /resumes/:resumeId` in one stretch; I re-ran that route and its neighbours (4,825 requests) and got 0 errors, so I count it as my client, not the server, but I did not find the cause. Not covered: the multipart upload route (type attacks on a file), the SSE route beyond a bad body, and `POST /internal/agent-tools/execute` (flag-gated, HMAC and run-token checked; read only).

## Wire capture against the documents (item 3)

| Call | On the wire | Against `PRIVACY_FLOWS.md` / privacy page |
|---|---|---|
| Resume parse (DOCX upload) | whole text; e-mail, phone, links masked; name, birth date, years, employer, school, and (here) the street and postcode sent | Matches the stated "name and years"; the address is a miss (M2) |
| ATS score explanation | no resume text | Matches |
| Job match explanation | job title, score, skills | Matches |
| Candidate summary | name, score, skills | Matches |
| Matching embeddings | masked name, e-mail, phone, address, links, graduation year; birth date, employer, school, employment years sent | Matches the table; the birth date is outside it |
| Stored-resume embedding, coach resume chunks | **unmasked in the structured fields** | **Contradicted (M1)** |
| Job embedding | job text including a contact e-mail written in the posting | Matches ("as written") |
| Coach message | typed text as typed | Matches |
| Skill-gap explanation | role and skills | Matches |
| Interview, learning plan, review | not captured (see "Not done"; review is broken, B1) | Unverified |

## Documents against what I measured

KNOWN_LIMITATIONS items I did not report as new: 1, 2, 3 (the 10-minute window; I did not re-time the default), 5 (except M2, which is worse than described: it is measured now), 6 (true), 7 (true for backend; the frontend has the same kind of flake, m7), 8, 9, 10 (workaround wrong, m3), 11. Item 4 is stale (D).

## Would I put my name on this repository's claims?

Not as written. The lease and claim-token work stands up to what I threw at it (14 of 15 mutants killed, concurrent takeovers, stale writers, a worker killed in a real drill), the tenant checks held, and no route returned a server error to an operator object or a wrong type. But the one round 1 change that touches every user, the privacy masking, shipped a defect that breaks resume review for anyone with a job history (B1) while the commit and the documents describe it as tested; the privacy documents describe masking on the retrieval and coach paths that the wire shows is not applied to the structured fields (M1); and phone and address masking, never re-measured after it was added, lets half of my probe's phone numbers through (M2). The documents are honest about the scanner and about most limits, but their numbers lag the code (section A, m6) and two stated workarounds do not work (m3).

The three things I would fix first:
1. B1: make `maskValueForProvider` safe on Mongoose subdocuments (convert with `toObject()` or guard cycles), and add an HTTP test that reviews a resume with one experience and one education entry.
2. M1: mask the structured chunk fields (summary, descriptions, skills) in `chunkResumeVersion`, test it with contact details inside those fields, and correct `PRIVACY_FLOWS.md` whichever way the test lands.
3. M2: re-run the masking probe, fix bare 10-digit and national-format numbers and the DOCX line flattening before the address masker, and publish the new survivor count next to the privacy page's claim.

## Files in this directory

`REPORT.md` (this file); `D-injection.txt`, `E-masking.txt`, `A-*.txt`, `F-*.txt`, `G-*`; `raw/`: the test sources and scripts I wrote (`attacks.test.js`, `routefuzz.test.js`, `wire.test.js`, `tenant.test.js`, `mutants.js`, `masking-probe.js`, `run-injection.js`, `analyze-wire.js`, `injection-sets.json`), their results, and `repro-review-500.md`. The three large HTTP logs of the route fuzz (about 90 MB, request log lines only) were deleted; the results file keeps the per-route status counts and every non-4xx answer, and `routefuzz-summary-lines.txt` and `routefuzz-output-first-200-lines.txt` show the run. The test files need the integration stack and, to run, a copy under `backend/test/integration/` (they import the repository's harness); they are not left there.
