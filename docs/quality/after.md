# After (final report, Phase 10; figures re-measured on the code after the closing pass of audit round 2)

Every figure cites a saved output. A figure that was not re-measured on the final code says so and names the run it comes from. Baseline: `docs/quality/before.md` (commit 07c97c8, 2026-12-19).

| Gate | Before | After | Output |
|---|---|---|---|
| Backend strict types | 121 files in program, 57 clean, 1296 errors | 297 of 297 files clean, 0 errors | `docs/TYPECHECK.md`, `docs/EVIDENCE.md` (E-6) |
| Frontend strict types | not checked (no types) | 212 of 212 files clean, 0 errors (JSDoc under `checkJs` strict; no `.ts` files) | `docs/evidence/frontend-typecheck-5a-2026-12-20.txt` |
| Backend unit coverage | statements 74.62, branches 74.48, functions 62.85, lines 75.3 | 78.35 / 76.23 / 67.47 / 79.16 (re-measured after the closing pass; was 78.16 / 75.94 / 67.22 / 78.99 after round 2 and 76.95 / 75.4 / 66.25 / 77.55 after round 1; gate 75 / 74 / 63 / 76, unchanged) | `docs/evidence/round-2-fixes/backend-unit-coverage-closing.txt` |
| Backend coverage, unit and integration together | not measured | 92.67 / 87.16 / 91.07 / 94.03 (gate 92 / 86 / 90 / 93, in CI) | `docs/measurements/backend-coverage-merged-2026-12-21.json` |
| Frontend coverage | 59.92 / 59.59 / 44.77 / 63.68 | 94.23 / 88.7 / 91.93 / 95.16 (gate 93 / 87 / 91 / 94, unchanged) | `docs/evidence/round-1-fixes/frontend-coverage.txt` |
| Frontend tests | 26 files, 217 passed, 12 skipped | 54 files, 490 passed, 12 skipped (the 12 skipped were already there; none added; after the closing pass) | `docs/evidence/round-2-fixes/verify-closing.txt` (stage list; counts read from that run's output) |
| Frontend bundle (gzip) | entry 125.2 kB, largest other 105.2, total 373.3 | entry 106.4, largest other 105.2, total 393.2 (budgets 110 / 112 / 400; measured after audit round 2, `docs/evidence/round-2-fixes/frontend-final.txt`; the closing pass changed one page's text only, and the bundle-budget stage passed in `docs/evidence/round-2-fixes/verify-closing.txt`, I did not save its figures) | `frontend/scripts/check-bundle.mjs` output |
| axe in a real browser | none | zero violations on 19 pages, light and dark, no allow-list | `docs/evidence/browser-checks-2026-12-20.txt` (104 passed) |
| Lighthouse (mobile, median of 3) | none | landing performance 98, accessibility 100, best practices 96, SEO 100, LCP 960 ms, CLS 0 | `docs/measurements/lighthouse-2026-12-20.json` |
| Visual regression | none | 24 baselines made in the CI Linux image | `e2e/browser/__screenshots__/` |
| API fuzz (Schemathesis) | none | 67 of 67 operations, 3,300 cases at 100 examples per operation, 0 failures after one fix (a 500 on `targetRole`) | `docs/evidence/schemathesis-2026-12-21.txt` |
| Mutation gate | global break 78 | global break 90; every unit file between 96.30 and 100 in the last full run | `docs/evidence/mutation/run-50532484281-scores.txt` |
| Drills with postmortems | 1 (game day) | 5; the worker-kill drill found jobs lost after a crash, fixed | `docs/DRILLS.md` |
| CI jobs with a timeout | 9 of 24 (counted from the workflow files before the change) | every job (a test holds it) | `backend/test/workflowTimeouts.test.js` |
| Docs | no index | index of every document, link check as a test | `docs/README.md`, `backend/test/docsLinks.test.js` |
| Backend tests | 141 files, 1419 passed | unit: 175 files, 1798 passed (after the closing pass, `docs/evidence/round-2-fixes/backend-unit-coverage-closing.txt`; it needed retries because of machine load: one DOCX bomb test timed out at 30 s while another program held the CPU, and two runs hit the known start-up flake FLAKE-2); integration (real MongoDB, Redis, Mailpit, the Python service): after the closing pass, locally, each of the 3 passes 46 files (45 passed, 1 skipped), 445 passed, 3 skipped, plus the Redis outage test 6 passed (`docs/evidence/round-2-fixes/integration-pass1-closing.txt`, `integration-pass2-closing-default-pool.txt`, `integration-pass3-closing.txt`, `integration-redisdown-closing.txt`); pass 2 failed twice locally under `--pool=vmForks` (a test that sets `AI_SERVICE_URL` empty leaks into the next file in the same worker) and passes on the default pool CI uses (`integration-pass2-closing-first-attempt-failed.txt`, `integration-pass2-closing.txt`); before: 41 files, 408 passed, 3 skipped (local, 2026-12-22); CI, each of its 3 passes: 41 files, 641 passed ([run 51089029546](https://github.com/aditsharma14/AI-Carrer/actions/runs/51089029546), job "Integration tests (real MongoDB and Redis)", commit 987ba35). Why 408 and 641: the 3 skipped are POSIX-only (`lifecycle.test.js`); `concurrency.test.js` repeats its 5 scenarios 5 times locally (25 tests) and 50 times in CI (`CONCURRENCY_REPEAT`, 250 tests); 411 - 25 + 250 = 636, and 5 repository tests were added after the local run. After the review fixes, the same job on the next commit ([run 51121500501](https://github.com/aditsharma14/AI-Carrer/actions/runs/51121500501)) shows 650 passed in each of its 3 passes; after audit round 2 ([run 51291510635](https://github.com/aditsharma14/AI-Carrer/actions/runs/51291510635)), 46 files and 673 passed in each of its 3 passes | `docs/evidence/round-1-fixes/backend-unit-coverage.txt`, `docs/evidence/round-1-fixes/integration.txt` |
| ai_service tests | 555 passed, 1 skipped | 663 passed, 1 skipped, 1 deselected (after the closing pass) | `docs/evidence/round-2-fixes/ai-service-closing.txt` |
| Files over 300 lines | 8 files, largest 518 | none in backend/src or ai_service/src (the gate holds) | `docs/evidence/round-1-fixes/file-size.txt` |
| npm audit, pip-audit, gitleaks | see before.md | audit ratchet holds: backend 9 moderate, frontend 2 low, 0 high or critical (the bullmq advisories are KNOWN_LIMITATIONS 12; I did not break the 9 down package by package); pip-audit: every requirements file clean except pillow CVE-2026-137940 in the lab file, which has the one owner-allowed ignore (review by 2027-01-20, KNOWN_LIMITATIONS 13); gitleaks clean in the last Security run that reached it; Trivy red on glibc CVE-2026-146838 (no fixed version for Debian 13, no ignore) | `docs/evidence/round-2-fixes/health-closing.txt`, KNOWN_LIMITATIONS 13 |
| Injection scanner on held-out sets | see docs/EVIDENCE.md E-12 (same author caveat) | **blind, independent auditor: round 1 5 of 30 detected and 3 of 30 benign flagged; round 2 (different set, after the fixes) 23 of 30 detected and 5 of 30 benign flagged** | `docs/audit/round-1/D-injection.txt`, `docs/audit/round-2/D-injection.txt`, `docs/PROMPT_INJECTION_MEASUREMENT.md` |

## Two audit rounds and a closing pass, honestly

An independent auditor read the repository twice, in a fresh session each time, and fixed nothing; I fixed what they found. Each report was committed unchanged before any fix. [Round 1](../audit/round-1/REPORT.md) led to [round-1-fixes.md](../audit/round-1-fixes.md), [round 2](../audit/round-2/REPORT.md) to [round-2-fixes.md](../audit/round-2-fixes.md), and a closing pass on the masking that the second round's fixes had made too eager.

| | Round 1 | Round 2 | Closing pass |
|---|---|---|---|
| What they found | a worker that is slow but alive loses its result; a job that kills its worker is reclaimed without limit; operator objects reach Mongo filters on routes with no schema; the injection scanner detected 5 of 30 attacks and flagged 3 of 30 benign texts; the privacy page understated what leaves and phone and address were never masked | `POST /resumes/:id/review` returned 500 whenever the resume had experience or education (a blocker: every test used plain objects, none a Mongoose document); summary, skills, experience and education reached embeddings, the coach, scoring and the Python service unmasked; bare 10-digit mobiles and addresses survived masking; one lease mutant survived the tests | masking destroyed real resume content (12 lines the owner named, for example "Led 5 Google Drive integrations" became "[ADDRESS]" and "Processed 8500000000 rows in Spark" lost its number to "[PHONE]") |
| What changed | lease heartbeat, claim tokens, reclaim limit, cleanup of stopped jobs, strict `validate()` on every route that reads input, a rebuilt scanner, phone and address masking, an honest privacy page | the review fix, one function that masks every resume field and the account name on every path, phone, address and DOCX line-break masking, a maximum job run time, a lease-test for the surviving mutant | street words inside a sentence are masked as their own span and only after a cue; a bare number next to a currency or a counted noun is not a phone; phones masked in skills, titles, schools and degrees, the name in a degree; three Indian address forms masked; one pip-audit ignore |
| How it is held | a test that failed first for each fix, saved next to the passing run | the same, plus wire-capture tests for the JavaScript and the Python paths | 12 named lines and 40 more written and frozen in a commit **before** any rule changed: 20 of 40 were changed by the round 2 rules, 0 of 40 after (`docs/evidence/round-2-fixes/achievement-lines-before.txt`, `achievement-lines-after.txt`) |

Masking, measured on the probe the auditor wrote (`docs/audit/round-2/raw/masking-probe.js`, run unchanged) and on a held-out set I wrote and froze before the rules (`backend/eval/heldout/`):

| what | before round 2 | after round 2 | after the closing pass | source |
|---|---|---|---|---|
| probe, phone numbers that survive | 16 of 31 | 1 of 31 | 1 of 31 | `docs/audit/round-2/E-masking.txt`, `docs/evidence/round-2-fixes/masking-probe-closing.txt` |
| probe, street addresses that survive | 11 of 19 | 8 of 19 | 8 of 19 | same |
| held-out, phone numbers that survive | 16 of 37 | 0 of 37 | 0 of 37 | `docs/evidence/round-2-fixes/heldout-after-closing.txt` |
| held-out, street addresses that survive | 12 of 19 | 5 of 19 | 4 of 19 | same |
| held-out strings that must stay unchanged but changed | 0 of 34 | 0 of 34 | 0 of 34 | same |
| 40 new achievement lines changed by masking | not measured | 20 of 40 | 0 of 40 | `docs/evidence/round-2-fixes/achievement-lines-after.txt` |

The probe's name (7 of 20), email (5 of 14) and url (6 of 8) misses were not touched by either fix pass. The held-out set and the 40 lines were written by the people who wrote the rules, so these are measurements on those texts, not rates for real resumes.

## What is NOT proven

- **Masking is best-effort pattern matching.** It still misses addresses in several scripts (Chinese, Japanese, Russian, Polish), bare localities, a flat, house or sector number standing alone, phone numbers written in words, and many names; and by design a street word in a sentence with no cue word before it is left alone. See KNOWN_LIMITATIONS 5. Parsing a resume sends the name and the years unmasked, and the privacy page says so.
- **The stored embeddings of real users were never refreshed.** `backfill-embeddings.js --refresh` exists and is documented; it was not run on any real database (OWNER-TASKS).
- **Nothing here has seen real traffic.** There is no live deployment; every SLO, capacity and cost figure is a proposal or a simulation, and the free-tier AI providers were exercised with synthetic data only.
- **The injection scanner is weak against paraphrase and other languages.** Blind result in round 1: 5 of 30 detected and 3 of 30 benign flagged; in round 2, on a different set, after the general fixes: 23 of 30 detected, 7 missed (a French paraphrase and attacks in Hindi, Russian, Chinese, Japanese, Arabic, Turkish) and 5 of 30 benign sentences flagged, which deletes them (KNOWN_LIMITATIONS 4); not tuned further.
- **A handler that passes its maximum run time is abandoned, not cancelled** (ADR 0035), and a sweeper that dies between stopping a job and cleaning it up leaves the cleanup undone (KNOWN_LIMITATIONS 11).
- **Not tried by anyone:** two sweepers on two hosts with clock skew, and a MongoDB outage during a heartbeat.
- **Three moderate bullmq advisories remain** (they need a major upgrade, KNOWN_LIMITATIONS 12), and the Security workflow is red on Trivy for glibc CVE-2026-146838, which has no fixed Debian 13 package; I judge the function unreachable from this API (no locales in the distroless image), which is a reading of the advisory, not a test. One pip-audit ignore exists, for pillow in the lab notebooks only, to be reviewed by 2027-01-20.
- **Hand checks I could not do:** looking at the phone-size, keyboard-only and dark-mode pages by eye (no display); the Playwright end-to-end tests run only in CI.
- **Two auditors are not the world.** Both audits found real defects after the earlier work had been called done; a third could find more. Passing tests show the checked behaviour holds, not that the system is correct.

## What was not done, or is weaker than it sounds
- Frontend and backend coverage gates sit just under the measured numbers; they show the tests run the code, not that the code is right.
- The injection numbers are by the same author as the rules (docs/EVIDENCE.md E-12); a blind set is owed to the fresh audit.
- No real traffic exists, so every SLO and capacity figure is a proposal or a simulation.
- Mutation testing runs nightly on Linux, not on every push, and not on Windows (the runner crashes there).
- The local Vitest start-up flake (docs/TECHNICAL_DEBT.md, FLAKE-2) has no proven cause; CI never showed it.
