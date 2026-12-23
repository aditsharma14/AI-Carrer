# Audit round 2: what was fixed, how, and how it is held

Findings are from [round-2/REPORT.md](round-2/REPORT.md) (commit `b9bbbd6`), committed unchanged before any fix (commit subject "docs: audit round 2 (N=2) report and raw evidence, committed unchanged"). This is the last fix pass. Every behaviour change has a test that failed first, with the failing run saved next to the passing one in `docs/evidence/round-2-fixes/`. No test, gate or floor was weakened: the places where a test's expectation had to change are listed in "Expectations that changed" below, each with its reason. No figure here is invented; each is from a saved output named in the row. Documents cite commit subjects, not ids.

## Blocker and major

| finding | cause | fix | test (failed first) | evidence |
|---|---|---|---|---|
| **B1** `POST /resumes/:id/review` returns 500 when the resume has experience or education | The review masked the resume with `maskValueForProvider`, which walked Mongoose documents (subdocument arrays) as plain objects and recursed through their internals until the stack overflowed. Every test used plain objects, so none had a subdocument | `maskValueForProvider` converts Mongoose documents to plain data first (`toObject`, depopulated, no virtuals) and is safe on subdocuments, ObjectIds, Dates, Buffers and cycles (a cycle becomes `[circular]`) | `backend/test/maskValueForProvider.test.js` (6 tests, 4 failed before with a stack overflow); `backend/test/integration/realisticResume.test.js`: review with experience, with education and with both over HTTP on real MongoDB, and one realistic full resume sent through review, job post, ATS score, apply, match, candidates, candidate summary, search, seeker matches, skill gap, learning recommendations and plan, interview and coach with a stubbed provider: no 5xx, every AI job `done` (4 failed before) | `docs/evidence/round-2-fixes/B1-failing-before.txt` |
| **M1** Summary, skills, experience and education reach embeddings, the coach, scoring and the Python service unmasked; the account holder's name is never masked when it appears only in structured data; stored chunks may hold unmasked text | Several functions each chose what to mask. The coach built its chunks from `structuredData` with the old unmasked `chunkResume`; skills went straight into prompts and scoring inputs | One shared function `maskResumeVersion` / `maskStructuredData` (`backend/src/ai/privacy/maskAttributes.js`) masks every free-text field. Summary and descriptions get the whole treatment (names, email, links, phone, address, years); skills, titles, employers, schools and degrees are checked for emails and links only, so they are not changed for being short or capitalised. The account holder's name is looked up from the account (`modules/retrieval/accountNames.js`) and passed in at every path: embedding job, backfill, candidate search, seeker matching, the match processor and the coach. Skill lists in the skill-gap, learning, matching, summary and ranking prompts and in the scoring inputs sent to the Python service are masked (`maskSkills`, `skillList`). The Python masker (`ai_service/.../masking.py`) and the shared goldens are in step: 0 of 480 earlier golden outputs changed, `masking.golden.json` re-recorded and the parity tests pass | `backend/test/maskStructured.test.js` (11 tests, 6 failed before); `backend/test/integration/wireCapture.test.js` records the REAL outgoing request bodies of the embedding provider and the model provider over HTTP with contact details planted in every field, for embedding, review, ATS, match, search, coach, skill gap, learning plan, interview and parse (4 tests, failed before); `refreshStructuredMasking.test.js`: legacy rows carry the details, `backfill --refresh` replaces them in two tenants, the old text is gone, hashes equal the masked chunks, a second run refreshes 0, a worker given another org's id does nothing (5 tests, 2 failed before) | `M1-wire-failing-before.txt`, `M1-refresh-failing-before.txt`, `wire-capture-before.json`, `wire-capture-after.json` |
| **M1, refresh command** | Stored vectors and chunk texts written before the fix | The command is in `docs/RUNBOOK.md` and `docs/OWNER-TASKS.md`: `cd backend && node scripts/backfill-embeddings.js --refresh`. **It was not run on any real database** | as above | the two documents |
| **M2** Bare 10-digit Indian mobiles, national formats, non-ASCII digits and addresses on their own line survive masking; DOCX text was flattened to one line | The phone rule needed a `+` or separators; digits of other scripts were never read as digits; the address rule needed a line of its own and DOCX/PDF extraction joined all paragraphs | Phone rules for bare mobiles (10 digits starting 6 to 9, with 0 or 91), spaced national forms, a label (`tel`, `mobile`, ...) that accepts shorter numbers, and non-ASCII digits (Arabic-Indic, Devanagari, Bengali, full-width and others); address rules for unit, plot, house-number (`12/B`), post-box and longer-sentence forms. DOCX paragraphs and breaks and PDF lines are kept as line breaks. Years, date ranges, salaries, PIN-like ids, scores and version numbers are NOT masked (negative tests). Files split to stay under the 300-line gate: `maskPhone.js`, `maskAddress.js`, `maskContact.js` and the three Python equivalents | `backend/test/maskContactRound2.test.js` with `backend/test/fixtures/maskingRound2Cases.json` (17 cases that must be masked, 16 that must stay untouched; 20 failed before; DOCX and PDF line-break tests) | numbers below |

## Masking numbers, before and after

All from saved runs. The **probe** is the auditor's `docs/audit/round-2/raw/masking-probe.js`, re-run UNCHANGED (before: `docs/audit/round-2/E-masking.txt`; after: `docs/evidence/round-2-fixes/masking-probe-after.txt`). The **held-out set** (`backend/eval/heldout/`, 62 texts and 34 strings that must stay unchanged) was written and frozen, and its result on the old rules saved, in a commit made BEFORE the new phone and address rules were written (commit subject "masking held-out set (62 texts, 34 keep-strings) written and frozen before the new phone and address rules; result on the current rules saved (audit round 2, M2)"); after the rules, it was run once and the rules were not tuned to it.

| measure (items that survived masking) | before | after |
|---|---|---|
| probe, phone | 16 of 31 | **1 of 31** (`five five five, zero one four two`: a number in words) |
| probe, address | 11 of 19 | **8 of 19** |
| probe, email / url / name | 5 of 14 / 6 of 8 / 7 of 20 | unchanged (5 of 14 / 6 of 8 / 7 of 20) |
| held-out, phone | 16 of 37 | **0 of 37** |
| held-out, address | 12 of 19 | **5 of 19** (4 of 19 after the closing pass, see below) (`Flat 302`, `12/B, Gandhi Road`, `Plot 12`, `House No. 7`, `Sector 5`) |
| held-out, email | 0 of 2 | 0 of 2 |
| held-out, strings that must stay unchanged but were changed (false positives) | 0 of 34 | **0 of 34** (`maskResumeText` and `maskForProvider` both) |

Said plainly: phone masking is now good on the formats in both sets, and **address masking still misses a lot**: 8 of 19 in the probe and 5 of 19 held-out, mostly non-English addresses (Chinese, Japanese, Russian, Polish), bare localities and estates, and the short Indian-style forms. The held-out set is small and written by the same people as the rules, so 0 of 37 and 0 of 34 are statements about those texts, not rates for real resumes. The numbers are in `docs/KNOWN_LIMITATIONS.md` item 5, `docs/PRIVACY_FLOWS.md`, `docs/MASKING_AUDIT.md` and on the privacy page (`frontend/src/features/public/PrivacyPage.jsx`, test `LegalPages.test.jsx`, failed before: `docs/evidence/round-2-fixes/privacy-page-failing-before.txt`).

## Minor

| finding | what was done | test (failed first) | evidence |
|---|---|---|---|
| **m1** a hung handler holds its job for ever | `AI_JOB_MAX_RUN_MS` (default 30 minutes; the server refuses to start unless it is longer than the lease). After it, the job ends as a final failure with a message saying it may be hung, the type's cleanup runs, the heartbeat stops. The handler is not cancelled (KNOWN_LIMITATIONS 3) | `finalFailure.test.js` (3 max-run tests; before the fix two of them hung for the length of the recorded duration because nothing stopped the handler), `envSchema.test.js` (4) | `minors-failing-before.txt` |
| **m2** "lost 3 times" when it was lost 4 | The message now says `lost ${maxReclaims + 1} times (the run and each of ${maxReclaims} reclaims ...)`; RUNBOOK, KNOWN_LIMITATIONS 3 and ADR 0034 use the same count | `repositoryTransitions.test.js`, `leaseHeartbeat.test.js` | `minors-failing-before.txt` |
| **m3** limitation 10's workaround did not work | The fix was small, so it was made: the file delete moved from the parse handler into `onDone`, which runs only for the claim that completed the job. Limitation 10 is rewritten as fixed, with what is left (a Resume already lost before the fix: upload again) | `finalFailure.test.js`: "the uploaded file is deleted by the claim that completed the parse" (3 tests) | `minors-failing-before.txt` |
| **m4** mutant M11 survived | A test puts a finished BullMQ job (completed by a real bare worker) behind an expired `processing` row and asserts the sweeper reclaims it and the BullMQ job is `waiting` again. With the mutant (`if (false) await old.remove()`) the test fails: `reclaimed` is 0 | `sweeper.test.js`: "a reclaimed row whose old BullMQ job already finished is put back as a waiting job" | `docs/evidence/round-2-fixes/m4-mutant-M11-killed.txt`; the mutation floor is checked by the mutation run below |
| **m5** `claimToken` was not type-checked | `heartbeat`, `complete`, `release` and `markFailed` refuse anything but a non-empty string; `markFailed` without a token only for `undefined`/`null` (the queued path) | `repositoryTransitions.test.js`: "an object, a number or an empty string is never a claim token" | `minors-failing-before.txt` |
| **m6** stale figures and route table | Figures re-measured from the final code (below); `docs/audit-evidence/03-route-table.js` now reads every module folder instead of a list of nine, and prints 67 routes, including the 7 the audit named. `inputPolicy.test.js` walks the real router, so it already covered those 7 | the route count test (`routeCoverage.test.js`, `inputPolicy.test.js`) | `docs/evidence/route-table-after-round-2.txt` |
| **m7** the slow lazy-page frontend tests | The cause was in the test, not the lazy loading: "switches between organizations" waited for a `menuitemradio` that does not exist and fell back to `menuitem` only after the whole 4 s wait. It now waits for the `menuitem` the menu actually has. The analytics test paid for the first import of the lazy chunks, so the file loads the chunks its tests open once, before the tests. No timeout was raised | `recruiter.org.integration.test.jsx` | `m7-frontend-before.txt` (switch test 4393 ms), `m7-frontend-after.txt` (449 ms; analytics 1129 ms to 406 ms) |
| **m8** scanner misses and false positives | Documented, not tuned: KNOWN_LIMITATIONS 4 and `PROMPT_INJECTION_MEASUREMENT.md` give the blind 23 of 30 detected and 5 of 30 benign flagged, the languages missed, and that a false positive removes the sentence from the parsed resume | n/a | `docs/audit/round-2/D-injection.txt` |
| **m9** another org's job id and an id that exists nowhere answered differently | `GET /jobs/:jobId/candidates` looks the job up in the caller's organization first; both cases return 404 with the same body (only the request id differs) | `isolation.test.js`: "answers the same for tenant A's job as for a job that exists nowhere" (failed before: 200 for both) | `m9-failing-before.txt`, `m9-passing-after.txt` |
| **m10** `new: true` | `returnDocument: 'after'` in all of `backend/src` (13 files), pinned by `mongooseOptions.test.js` | `mongooseOptions.test.js` | `minors-failing-before.txt` |
| **m11** advisories | mongoose 9.12.3 to 9.13.6 (in range, exact pin kept). `npm audit` in `backend/`: the mongodb OIDC advisory is gone; 3 moderate advisories remain, all through bullmq 5 (cron-parser, semver), fixed only by bullmq 6, a major upgrade: KNOWN_LIMITATIONS 12 (reason, risk, workaround) and TECHNICAL_DEBT SEC-A1. Nothing is ignored | the integration suite on the new mongoose | `m11-npm-audit-after.txt` |

## Fixed forward after the first CI run on the pushed commit

CI on the first push (the commit after the held-out set) failed in two steps that are not about this round's code, and both were fixed in the next commit:

- **`npm audit --omit=dev --audit-level=high` (frontend) and the audit ratchet**: an advisory for `es-toolkit` (high, GHSA-mc5p-3gj7-h877) was published after the last green run and reached the frontend through `recharts`. `npm audit fix` raised `es-toolkit` from 1.48.1 to 1.54.0 inside the declared range (lockfile only); the audit then reports 0 high in the frontend and the ratchet holds (`docs/evidence/round-2-fixes/audit-ratchet-after.txt`). The frontend tests, build and bundle budget were re-run on it (`frontend-final.txt`).
- **`screens.test.jsx`**, the first Dashboard test, waited 5 s on the cold import of its lazy chunk in one full run (the same cause as m7). Each screen's module is now imported once in a `beforeAll` before its tests (the hook returns nothing: a function returned from a hook runs as its teardown, which is what the first attempt got wrong). No timeout was raised.

## Item 5: what the wire shows now

| flow | captured by | result |
|---|---|---|
| review, ATS, match, search, coach, skill gap, learning plan, interview, parse, embedding on the JavaScript path | `wireCapture.test.js` | no email, phone, address or link in any body; the name only in the parse and, by the documented rule, the candidate summaries a match run asks for, and in the review when the resume's own summary has it |
| an uploaded DOCX with realistic text | `wireCapture.test.js` | the parser gets the text with `[ADDRESS]`, `[EMAIL]`, `[PHONE]`, `[URL]` and the name; the embedding that follows has none of it |
| the Python AI service path, both legs (Node to service through a recording proxy; service to model at the fake provider it was started with), service called back into Node | `wireCaptureService.test.js` (in the CI pass where the service is up; the other two passes check their own configuration) | the tightened Node-to-service assertion found one real leak, in the scoring inputs: a skill entry holding an email was sent to the service. Failed before (`wire-service-failing-before.txt`), fixed with `maskSkills`, passing after (`wire-service-passing-after.txt`). Service to model: no contact detail, the service's own key on every call |

`docs/PRIVACY_FLOWS.md` was corrected where it differed (its notes list four corrections: coach and stored-resume embeddings, the name in a match run's candidate summaries, the name in the review, and skill lists), and has a section for the service path.

## Expectations that changed (nothing else was weakened)

- `backend/test/docxLimits.test.js`: a DOCX with two paragraphs now extracts as `'Senior engineer\nBuilt APIs'`, not `'Senior engineer Built APIs'`. Deliberate (M2): the line break is what lets an address on its own line be recognised.
- `backend/test/pipeline.test.js`: the expected update options are `{ returnDocument: 'after' }` (m10).
- `repositoryTransitions.test.js` and `leaseHeartbeat.test.js`: `/lost 4 times/` where they asserted the audit-identified wrong count, and `/lost 3 times/` (was `2`) in the `failExhausted` test with a limit of 2 (m2). That last one was found by the first full integration pass, which failed on it in passes 1 and 2 (`integration-pass1-flags-off.txt`, `integration-pass2-service-up.txt`).
- `isolation.test.js`: a job of another organization is a 404, not a 200 with an empty list (m9).
- `candidateList.test.js`, `pipeline.test.js`, `resumeText.test.js`: their mocks gained the job lookup and the account-name lookup that the code now makes (the behaviour they test is unchanged).
- `ops/security/secret-scan-allow.json`: one entry, with a reason, for `docs/audit/round-2/F-secret-grep.txt`, the auditor's grep listing, which quotes the repository's known fake key. No existing entry was changed and the scan was not loosened.
- `frontend/src/test/recruiter.org.integration.test.jsx`: the wait for `menuitemradio` removed (m7).
- `docs/EVIDENCE.md` E-1: 35 ADRs (ADR 0035).

## Figures re-measured from the final code (m6)

| figure | audit's number | documents said | measured now | saved output |
|---|---|---|---|---|
| backend unit tests | 170 files, 1680 passed | 1675 | **174 files, 1740 passed** (the 60 new tests are this round's) | `docs/evidence/round-2-fixes/backend-unit-coverage.txt` |
| backend unit coverage (statements / branches / functions / lines) | 77.82 / 75.42 / 66.48 / 78.58 | 76.95 / 75.4 / 66.25 / 77.55 | **78.16 / 75.94 / 67.22 / 78.99** (gate 75 / 74 / 63 / 76, unchanged) | same file |
| frontend tests | n/a (one flaky failure per run) | 489 passed, 12 skipped | **54 files, 490 passed, 12 skipped** (the 12 were already skipped) | `docs/evidence/round-2-fixes/frontend-final.txt` |
| bundle total (gzip) | 392.9 kB | 392.5 | **393.2 kB**, entry 106.4, largest other 105.3 (budgets 110 / 112 / 400); 393.1 before the es-toolkit fix below | `frontend-final.txt` |
| ai_service tests | 605 passed | 605 | **607 passed, 1 skipped, 1 deselected** | `docs/evidence/round-2-fixes/ai-service-pytest.txt` |
| integration, locally, each pass | n/a | CI: 650 | **445 passed, 3 skipped** (46 files, 1 skipped) in each of the 3 passes; the Redis outage test 6 passed. Why fewer than CI: `concurrency.test.js` repeats 5 times locally and 50 times in CI | `integration-pass1-flags-off.txt`, `integration-pass2-service-up.txt`, `integration-pass3-service-down.txt`, `integration-redis-down.txt` |
| API routes | 67 | 60 in the saved table | **67** | `docs/evidence/route-table-after-round-2.txt` |
| `npm audit` backend | 5 moderate | 11 (round 1 count) | **3 moderate** (bullmq 5 only) | `docs/evidence/round-2-fixes/m11-npm-audit-after.txt` |

`verify.js --keep-going` ran all 8 stages: lint, types, frontend format, lint, types, tests and build all passed; backend tests failed once on `routeCoverage.test.js` timing out at its default 5 s under load (it takes 2.5 s alone), which is why that test now has a 30 s timeout (its assertions are unchanged). The unit run is the coverage run above (1740 of 1740); after it, only the 30 s timeout on `routeCoverage.test.js` (re-run alone, passes) and the redaction of the call-back token in the saved capture of `wireCaptureService.test.js` changed.

## Not fixed, and why

- **Address masking still misses many** (8 of 19 in the probe, 5 of 19 held out); other masking misses (name, email, url) are not changed by this round. KNOWN_LIMITATIONS 5.
- **`backfill --refresh` was never run on a real database.** It is the owner's step (OWNER-TASKS).
- **Scanner:** 5 of 30 benign sentences are removed by false positives and 7 of 30 attacks are missed (other languages, a paraphrase). Not tuned. KNOWN_LIMITATIONS 4.
- **bullmq advisories** (3 moderate): need a major upgrade. KNOWN_LIMITATIONS 12.
- **A handler that passes `AI_JOB_MAX_RUN_MS` is abandoned, not cancelled.** ADR 0035, KNOWN_LIMITATIONS 3.
- **Limitation 11** (the sweeper dying between `failExhausted` and the cleanup) is unchanged.
- **Not tried by the auditor and not by me:** two sweepers on two hosts with clock skew; a MongoDB outage during a heartbeat.
- **Playwright end-to-end tests** do not run here (they need the full compose stack); CI runs them.
- Phase 10 was not started.

## Evidence index

`docs/evidence/round-2-fixes/` (failing and passing runs, captures, probe and held-out outputs, audit, coverage and integration passes), `docs/evidence/route-table-after-round-2.txt`. CI, CodeQL, Security and mutation runs on the final code commit: listed in the section below, added in the commit after the code commit once the runs had finished.

## Runs on the final code commit

The final code commit is the one whose subject starts "gitleaks: three fingerprints" (its backend source is identical to the commit before it, "fix forward: es-toolkit advisory..."; only `.gitleaksignore` and documents changed between them).

| workflow | run | result |
|---|---|---|
| CI | [51291510635](https://github.com/aditsharma14/AI-Carrer/actions/runs/51291510635) | **success**, every job; the integration job: 46 files, 673 passed in each of its 3 passes |
| CodeQL | [51291510661](https://github.com/aditsharma14/AI-Carrer/actions/runs/51291510661) | **success** |
| Mutation (manual, `gh workflow run mutation.yml --ref main`) | [51290570525](https://github.com/aditsharma14/AI-Carrer/actions/runs/51290570525) and [51291191908](https://github.com/aditsharma14/AI-Carrer/actions/runs/51291191908), on the "fix forward" commit; [51288086244](https://github.com/aditsharma14/AI-Carrer/actions/runs/51288086244) on the first push | **success**; `aiJob.repository.js` 95.24 (floor 92, unchanged), all files in the claims set at or above their floors |
| Security scans | [51291510559](https://github.com/aditsharma14/AI-Carrer/actions/runs/51291510559) | **failure: Trivy and pip-audit only**, on the two advisories with no fixed version (KNOWN_LIMITATIONS 13, OWNER-TASKS). gitleaks and npm-audit pass |

The first push's CI run ([51288073747](https://github.com/aditsharma14/AI-Carrer/actions/runs/51288073747)) failed on the frontend `npm audit` and the audit ratchet (the es-toolkit advisory, fixed forward) and was cancelled by the next push's run; the first Security run failed on gitleaks (the three fingerprints) as well as the two advisories.
