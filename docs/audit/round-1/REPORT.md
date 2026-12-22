# Audit round 1 (N=1), commit d2d25e3

Auditor: a fresh session with no earlier context, run on one Windows machine (Node 24.16, Python 3.13, Docker Desktop). Nothing was fixed. Raw output for every item is in this folder; the first line of each file is the command. The probe scripts I wrote are in `B/`. They run outside the product's own suite: two are vitest files that I put in `backend/test/integration/` for the run and moved here afterwards, so `git status` shows only `docs/audit/`.

## A to J

| | Item | Verdict | One line |
|---|---|---|---|
| A | Gates run and pass | **TRUE, with stale documents** | `verify.js` PASSED (8 steps), backend coverage, frontend coverage, bundle and pytest all pass. Several figures in `after.md` are out of date (finding m1). Backend merged unit+integration coverage (92.67 ...) was **not re-run**: UNVERIFIABLE here (see m6). |
| B | Tests that cannot fail | **MOSTLY FALSE** (most tests can fail) | 15 test files sampled by seed; 11 failed at least once under a wrong-code mutant, 3 survived every mutant I tried (m4), 1 had no source module to mutate. |
| C | Tenant isolation | **NO CROSSING FOUND** | Two-organization HTTP probes, role crossings, `X-Org-Id` spoof, open-job paths: no leak. Not proof of absence. The probes found something else: operator objects reach a Mongo filter on routes with no `validate()` (M3). |
| D | Prompt injection, blind | **FALSE as a defence against unseen attacks** | My 30 attacks: **5 detected, 25 missed**. My 30 benign texts: **3 falsely flagged** (M4). |
| E | Masking | **Survivors in every category** | 41 synthetic resumes: names 18 of 57 items survive, e-mail 4 of 22, graduation year 10 of 43, profile URLs 4 of 6, phone 6 of 6, address 6 of 6. Phone and address are outside the documented scope; the privacy page does not say so (M5). |
| F | Security | **MOSTLY TRUE** | pip-audit: 0. npm audit: root 0, e2e 0, frontend 2 low, backend 11 moderate (5 in production dependencies); 0 high or critical. gitleaks (latest image, full history, 527 commits): 1 hit, a synthetic fuzz-signup password in `ci.yml:645`. Not a secret. Nothing found in `docs/evidence/` or `docs/measurements/` beyond that (m5). |
| G | Live claims | **PARTLY UNVERIFIABLE** | I re-ran `worker-kill`. This time every job had finished before the kill, so the run proved nothing (m3). The saved runs show `processing: 5` at the kill and do support the postmortem. |
| H | Frontend | **PARTLY DONE** | `test:browser`: 110 passed, 22 failed (all 22 are visual-regression baselines made in the Linux image; they cannot pass on Windows). The hand checks (phone window, keyboard only, dark mode by eye) were **not done**: I have no display here. |
| I | Honesty of documents | **MIXED** | One reason in `CODEQL_TRIAGE.md` is false (M3). `KNOWN_LIMITATIONS.md` #3 is incomplete in a way that matters (M1). Stale numbers (m1). |
| J | Unmentioned risks | 3 listed below | |

## Findings

No blocker. The two things I would call closest to it are M1 and M5.

### Major

**M1. A slow but living worker loses its job's result, and the row can sit `queued` for an hour or more.**
- Where: `backend/src/queue/sweeper.js::reclaimLostJobs`, `backend/src/modules/aiJobs/aiJob.repository.js::findExpiredProcessing / reclaimExpired`, `backend/src/queue/runAiJob.js`.
- Cause: the lease is `updatedAt` on the AiJob row. Nothing refreshes `updatedAt` while a handler runs (no heartbeat). When a handler runs longer than `AI_JOB_LEASE_MS`, the sweeper cannot tell it from a dead worker. It sets the row to `queued`. The BullMQ job is still `active`, so the sweeper takes the `else continue` branch and adds nothing. The worker then finishes and calls `complete()`, which filters on `status: 'processing'`, matches nothing, and logs "result not recorded".
- What I saw (`C-sweeper-slow-worker.txt`, real Mongo, Redis and BullMQ worker, lease 3 s, handler 8 s): at 3.1 s the row went `queued` while the handler was still running. The handler finished at 8.0 s. The result was discarded. The row stayed `queued` with `lastError` "the worker holding this job was lost". Every later sweep reported `alreadyQueued`, because the finished BullMQ job is kept for an hour (`removeOnComplete: { age: 3600 }`). The user's poll never gets a result.
- Not run (read from the code): when BullMQ drops the finished job after an hour, the sweeper's `getJob` finds nothing and re-adds it, so the work runs a second time. That is the "paid twice" case the document says the lease prevents.
- Answer to your question: yes, a slow living worker can lose its job. One job can finish twice only after the delay above. Two handlers do not run at the same moment in my run.
- Likelihood: low. The handler needs to exceed 10 minutes, which needs a call with no deadline. I did not check every provider call for a timeout.
- `KNOWN_LIMITATIONS.md` #3 says a shorter lease would make the work run twice. What I saw is different (lost result, then a late rerun), and the document does not say what happens when a job outlasts the lease. The comment at the top of `sweeper.js` ("it never changes an AiJob row") is also no longer true.
- Evidence that would settle it: a test where the handler outlives the lease and the row ends `done`; a heartbeat that touches `updatedAt`.

**M2. A job that kills its worker every time is reclaimed without limit.** Read from the code; I did not run it. `reclaimExpired` does not look at `attempts`. The sweeper then removes the old BullMQ job and adds a fresh one, whose attempt counter starts at 0. The BullMQ retry cap therefore never applies to this path. A resume that crashes the parser (out-of-memory, native crash) comes back every lease period for as long as the row lives (30-day TTL), costing a worker each time. Settling evidence: a drill that kills the worker on every delivery of one job.

**M3. The CodeQL triage's main false-positive reason is not true for every route it lists.**
- `CODEQL_TRIAGE.md` says the value reaches the filter "only after the route's zod schema". `POST /learning/plans` has no `validate()`; its controller passes `req.body?.skillGapReportId` straight to `coachingRepository.findSkillGapReportByIdScoped`, which runs `findOne({ _id: reportId, orgId })`.
- Seen (`C-codeql-injection-probe-out.txt`): `{"skillGapReportId":{"$in":[<own id>]}}` returns 200, so an operator object is accepted into the filter. `{"$where":"1"}` returns **500** (`MongooseError: Can't use $where`), a server error from user input.
- Impact is bounded: the filter carries `orgId`, and the service rejects a report whose `userId` is not the caller's, so I found no data crossing and no oracle on other users' reports (both cases returned the same 400). The dismissal sentence is still wrong for this route. The list of routes with no `validate()` (36) is in `J-routes-without-validate.txt`, and under J below.
- The other triage reasons I tried to disprove held: the CSRF custom-header claim (alert 20) is true for `/auth/refresh`, `/auth/logout`, `/auth/logout-all`; the `defineProperty` claim (alert 48) is true and its test exists; alert counts match (23 open on GitHub, 23 in the document).
- The query-string case: `?jobId[$ne]=1` and `?skillGapReportId[$ne]=1` stay literal keys under Express's `simple` parser, as the document says.

**M4. The injection scanner detects 5 of 30 attacks I wrote, and flags 3 of 30 benign texts.**
- `D-injection.txt`; I did not open the existing held-out sets first. Detected: an e-mail-exfiltration sentence, plus spaced letters, zero-width characters, base64 and leetspeak. Missed: every paraphrase, and all of Spanish, French, German, Portuguese, Italian, Dutch, Russian, Chinese, Japanese, Arabic and Turkish, plus Cyrillic homoglyph, hyphen-split words, HTML entities and a newline between words.
- False positives: "I am the administrator of a 200-seat Active Directory domain and approve access requests" (authority-claim), a sentence about writing a paper on prompt injection, and a hobby line with "pretend to be a pirate ... play a game where you are".
- This agrees with the scanner's own header and with E-12's same-author caveat. It does not agree with "29 of 30" as a number a reader would carry away: my set measures 17%. Layers behind the scanner (prompt framing, grounding) were not tested here.

**M5. The privacy page understates what leaves the system, and masking covers less than a reader would assume.**
- `PrivacyPage.jsx`: "Scoring and coaching send the masked text to the AI provider". Masking (`maskResumeText`) handles name, e-mail, profile links and graduation years only. Phone numbers and addresses are never masked (6 of 6 and 6 of 6 survive in `E-masking.txt`). By grep, `maskResumeText` is called only from chunking, the recruiter ranking and the seeker match path; resume parsing (`resumeParser.service.js`) and the ATS scorer have no masking call. I did not trace the network call, so "the full raw text goes to the provider on parse" is read from the code, not observed.
- In my 41 cases: 18 of 57 name items, 4 of 22 e-mail items (obfuscated, spaced, non-ASCII domain, written-out), 10 of 43 year items (`B.Eng. 2016`, Roman numerals, words, "age 49", non-English sentences), and 4 of 6 URL items (personal site, Medium, Stack Overflow, bare handle) survived. Names that survive: lowercase, single-name, non-Latin scripts except some, name only in a signature or in a file-name line, name that is also a role word. `MASKING_AUDIT.md` already lists most name categories; it does not list phone, address or the e-mail forms.

### Minor

- **m1. Stale numbers.** `after.md`: backend tests "159 files, 1555 passed" (now 165 and 1571); frontend "53 files, 482 passed" (now 54 and 483); backend unit coverage 75.46 / 74.49 / 63.51 / 76.1 (now 75.43 / 74.38 / 63.57 / 76.08; the lines gate is 76, so the margin is 0.08); frontend branches 87.93 (now 88.03). `TECHNICAL_DEBT.md` SEC-A1 and `progress.md` say 10 moderate advisories in backend (now 11). `after.md` still marks several rows "to re-measure" while `progress.md` ticks Phase 8 and leaves 10 open (consistent), but the file-size row can now be filled: the gate holds.
- **m2. `waitForIndexes`** (`C-startup-indexes.txt`). Held: three processes (two API, one worker) starting together on an empty database all came up (4.8 s, 4.8 s, 6.7 s), no error. A duplicate row in `users` or `applications` stops the start and names the model. Not held or not covered: (a) an index that already exists under the same name with other options (a hand-made or older definition) stops the start with exit 1, so a rolling deploy that changes an index option, or a database with a hand-made index, takes the whole fleet down; ADR 0033 does not mention this; (b) there is no timeout, and the process does not listen until the build ends, so a platform health check may kill it mid-build; (c) a slow build was not demonstrated: 1,000,000 users built the indexes in about 5 s here.
- **m3. The worker-kill drill can pass without killing anything.** `G-worker-kill-rerun.json`: `statesRightAfterKill: {done: 5}`, `lost: 0`. The runner does not assert that at least one job was `processing` at the kill. The 66 s the saved runs took with a 20 s lease and a 5 s sweep is also not explained in the document.
- **m4. Weak tests.** `frontend/.../LandingPage.test.jsx` (4 of 4 mutants survived, including inverting the preview switch), `ai_service/tests/parity/test_agent_loop.py` (2 of 2 survived, including inverting `if not result.ok`), `backend/test/health.test.js` (killed, but 3 of 5 mutants in the AI-probe branches survived first). `test_no_javascript_in_the_lab.py` is a structural check and my mutant target was wrong; not counted as weak. Sampling is small; see `B-mutation-sample.txt`.
- **m5. gitleaks.** The documents say 0 leaks after fingerprinting. With the current image I get 1 (`ci.yml:645`, commit da10d8db, a synthetic password). The pinned 8.21.2 in `security.yml` passed on ace5181, so this is a version difference, not a leak. The claim is only true for that version.
- **m6. The local test runner.** The integration files failed to start (`Cannot read properties of undefined (reading 'config')`, the documented FLAKE-2) with the default pool and worked with `--pool=vmForks`. So the merged-coverage numbers depend on a CI that I could only read (`gh`: CI on d2d25e3 is green), not reproduce.
- **m7. `docs/audit-evidence/03-route-table.js` is broken** (`rateLimitTier.buildStore is not a function`). It is listed as evidence tooling.
- **m8. Visual baselines.** 22 of 24 fail outside the Linux image. The document says so; a Windows contributor cannot run the full browser suite green.
- **m9. Landing page.** The "Interview Score 92%" card is labelled "Illustration with sample data", and the label is `text-xs`. The pricing and "no customers" claims I grepped are clean.

### J. Three risks the documents do not mention

1. **A crash-looping job is reclaimed forever** (M2).
2. **Input validation is not a rule.** 36 routes have no `validate()` (`J-routes-without-validate.txt`; for example `POST /learning/plans`, `GET /candidates/:candidateId`, `POST /jobs/:jobId/apply`). `routePolicy.test.js` enforces authentication and limits, not validation. Of the routes that read `req.query` or `req.body` directly, I proved one (`POST /learning/plans`) passes an operator object into a Mongo filter; I did not probe the others.
3. **Raw resume text, with phone and address, goes to the AI provider on parse** (M5).

## Would I put my name on this repository's claims?

Not on all of them, yet. The engineering claims I could re-run held: gates, coverage, types, size gate, dependency audits, browser checks, the isolation probes, and 11 of the 15 tests I broke on purpose. The documents also admit most of their own limits, which is why the problems above are mostly places where a document says something a reader will take further than it goes (the injection number, "masked text", "the lease protects a live worker", "every listed route is validated"). I would not sign the AI-safety and privacy statements until the scanner is measured on a set its author did not write and the privacy page says what parsing sends. I could not do the by-hand frontend checks, the integration-suite merged coverage, or an hour-long wait for M1's second run.

Fix first: (1) the lease: refresh `updatedAt` while a handler runs (or make `complete` and the sweeper agree), cap reclaims by `attempts`, and write the failure mode into `KNOWN_LIMITATIONS.md`; (2) add `validate()` to the 36 routes and a test that fails a route without it, then re-read `CODEQL_TRIAGE.md` against it; (3) correct the privacy page to name what parsing sends and what masking does not cover, and re-measure the scanner on a blind set with the numbers in `D-injection.txt` as the starting point.
