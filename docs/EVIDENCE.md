# Evidence

Every number the README states links to a row here: the claim, the number, the script that produces it, the CI run (or "local") and what was **not measured**.
`backend/test/evidence.test.js` fails when a README number has no row, and re-computes the rows marked **live** from the repository.
Numbers from a CI runner or a laptop are labelled SIMULATED or local: none is a production number.

| ID | Claim | Number | Script | CI run | NOT measured |
|---|---|---|---|---|---|
| E-1 | Architecture decision records | **25** (live) | `ls docs/adr/0*.md` | n/a | whether every ADR still matches the code |
| E-2 | Integration test files and tests, per pass (flags off, AI service up, AI service down) | 34 files, 599 tests in each of 3 passes | `npm run test:integration` (CI) | [49277533824](https://github.com/aditsharma14/AI-Carrer/actions/runs/49277533824) | not run locally (no Redis, no Docker on the author's machine) |
| E-3 | Frontend coverage (statements, branches, functions, lines), floors in `frontend/vite.config.js` | 59.92, 59.59, 44.77, 63.68 percent; floors 58, 58, 43, 62 | `cd frontend && npx vitest run --coverage` | local | statement coverage is not test quality |
| E-4 | Frontend entry bundle, gzip | 125.2 kB (budget 135) | `cd frontend && npm run build && npm run check:bundle` | [49277533824](https://github.com/aditsharma14/AI-Carrer/actions/runs/49277533824) (budget held) | real-network load time, runtime performance |
| E-5 | Staging load test on a CI runner (SIMULATED): requests, availability, non-AI p95, jobs finished | 450 requests, 100 percent, 15.7 ms, 36 of 36 | `.github/workflows/staging.yml` | [49268549752](https://github.com/aditsharma14/AI-Carrer/actions/runs/49268549752) | production traffic, real model latency |
| E-6 | Files with zero strict type errors (`tsc --checkJs --strict`) | 116 of 270 (live: the baseline file holds 846 errors; the check now covers all of backend/src, it covered 121 files before) | `cd backend && npm run typecheck` | [49277533824](https://github.com/aditsharma14/AI-Carrer/actions/runs/49277533824) | files outside the checked folders |
| E-7 | HTTP routes in the generated OpenAPI document | **63** (live) | `node backend/scripts/openapi.js` | [49277533824](https://github.com/aditsharma14/AI-Carrer/actions/runs/49277533824) | response body schemas (not described by the code) |
| E-8 | Routes named by at least one backend test | **59** of 63 (live) | `node backend/scripts/route-coverage.js` | local | whether a test asserts anything useful; paths built by concatenation |
| E-9 | AI capabilities with a JavaScript fallback and a parity or contract test | **8** (live) | `backend/test/architectureFitness.test.js` | local | quality of the fallback answers |
| E-10 | Prompt-injection TUNING corpus detected by the scanner (the cases the rules were written against; see E-12 for unseen phrasing) | **27** of **34** (live) | `backend/test/injectionCorpus.test.js` | local | real attackers; other layers of defence |
| E-11 | Backend lockfile entries with no integrity hash or no resolved URL | **0** of 543 | `node ops/security/check-supply-chain.js` | [49343176361](https://github.com/aditsharma14/AI-Carrer/actions/runs/49343176361) | `npm audit signatures` (could not run: network); whether the registry bytes are what the maintainers published |
| E-12 | Held-out injection set (20 fresh cases, never used to tune a rule) detected by the scanner; false positives on a 30-case benign corpus | **3** of **20** held-out; **0** of **30** benign | `backend/test/injectionHeldOut.test.js` | local | real attackers; other layers of defence; non-English and paraphrased attacks |
