# Staff Transformation Progress

Single source of truth for the status of the transformation. Updated at the end of every task. Findings are defined in [`STAFF_ENGINEERING_AUDIT.md`](STAFF_ENGINEERING_AUDIT.md); order and gating in [`STAFF_ENGINEERING_ROADMAP.md`](STAFF_ENGINEERING_ROADMAP.md).

**Statuses:** NOT STARTED, IN PROGRESS, BLOCKED, COMPLETED, VERIFICATION REQUIRED.
A task is COMPLETED only when the completion criteria for **its type** are met (below). Anything that could not be verified in this environment is VERIFICATION REQUIRED, with where it will be verified.

## Completion criteria by task type

The standard is not lower for audit and documentation tasks; it is different, because they change no code and so have no tests to run.

| Type | Task kind | COMPLETED only when |
| --- | --- | --- |
| A | Audit only | Every claim is classified EXECUTED (a probe or measurement was run) or STATIC (read from code); every EXECUTED claim has a script a reader can re-run (`docs/audit-evidence/`); limits of the evidence are written down; no application file changed |
| B | Implementation | Tests exist and were run (real-database tests for anything touching data access); lint and build were run; the diff was inspected; documentation was updated; the linked finding's closure rule is met (CI evidence for P0) |
| C | Verification | The check ran against the real target (not a mock); its output is recorded with date and environment; a failing result is recorded as failing |
| D | Documentation only | Links and cited `file:line` references resolve; counts agree across documents (`audit-evidence/10-governance-doc-check.js` reports no errors); no claim is stronger than its evidence |

## Approval states (kept separate on purpose)

| State | Status | What changes it |
| --- | --- | --- |
| Phase 0 audit completion | **COMPLETED** (evidence reproducible from `docs/audit-evidence/`) | Already met |
| Phase 0 approval | **APPROVED WITH CONDITIONS** (2026-11-25, by the user); see [`PHASE_0_APPROVAL_REVIEW.md`](PHASE_0_APPROVAL_REVIEW.md). Conditions: commit the governance documents and evidence; correct `GAP_ANALYSIS.md`; record D1; keep TEN-01 and TEN-02 open until real-MongoDB and tenant-isolation tests pass; preserve all P0 gates and dependencies | Met once the documentation commit is reviewed and made |
| Authorization to start Phase 1 | **GRANTED FOR M1.0, M1.1 and M1.3** (all merged to `main`, 2026-12-04); **M1.2 authorized and done (2026-12-04)**; **M1.4a, M1.4b and M1.6 authorized and done (2026-12-04)**; **M1.5 (sessions) authorized and done (2026-12-04) as part of the task "Authorization, sessions and code health"**, which also covered RBAC-01, AUTH-02/03/04, SEC-04, SEC-05, SEC-06, AUD-01 (partial), DEBT-01 and DOC-01. Landing mode: direct to `main`, merge commits, no pull requests | A separate explicit authorization per milestone |
| Phase 1 completion | **IN PROGRESS** (M1.0 and M1.1 COMPLETED; M1.3 COMPLETED; M1.2 COMPLETED) | Every Phase 1 exit criterion met, with CI evidence |
| Production readiness | **NOT ASSESSED** | Phase 10; this programme does not claim it |

## Phase overview

| Phase | Status | Gate |
| --- | --- | --- |
| 0 Staff engineering audit | **COMPLETED**; approved with conditions (see approval states) | n/a |
| 1 Backend correctness and architecture | IN PROGRESS | Phase 0 approved with conditions; authorized one milestone at a time |
| 2 AI infrastructure | NOT STARTED | Blocked by Phase 1 exit (no open P0) |
| 3 Persistent RAG | IN PROGRESS (partly) | Started 2026-12-04 by the user's explicit instruction while Phase 1 and 2 exit criteria are still open. Done: M3.2 to M3.4 in part, M3.5 in part (see the task section). Not done: the rest of M3 |
| 4 Agent architecture | NOT STARTED | Blocked by Phase 2, 3 |
| 5 Product completeness | NOT STARTED | Blocked by Phase 1, 3 |
| 6 Distributed systems | NOT STARTED | Blocked by Phase 1 |
| 7 Security | NOT STARTED | Blocked by Phase 1, 5 |
| 8 Performance and observability | NOT STARTED | Blocked by Phase 1, 6 |
| 9 Testing | NOT STARTED | Begins inside Phase 1 (M1.0) |
| 10 Production readiness | NOT STARTED | Blocked by all |

**Open P0 findings:** none. TEN-01 and TEN-02 were closed on 2026-12-04 (evidence in the M1.1 section). Phase 1 itself is still IN PROGRESS, so phases 2 and later remain gated by Phase 1's exit criteria.

---

## Phase 0: Staff engineering audit

### Task 0.1: Repository and dependency inventory
- **Status:** COMPLETED
- **Files changed:** none (read-only)
- **Tests added:** none
- **Tests executed:** none applicable; counts gathered by script (151 backend files / 7,062 lines, 129 frontend files / 6,034 lines, 17 models, 47 endpoints, 25 backend test files plus `setup.js` / 162 tests (first recorded as "26 files", which counted `setup.js`; corrected during the governance review), 5 frontend test files / 31 tests)
- **Results:** recorded in the audit, section 2
- **Known limitations:** no circular-dependency analysis was run
- **Next steps:** none

### Task 0.2: Tenant isolation and data-access audit
- **Status:** COMPLETED
- **Files changed:** none
- **Tests added:** none (probes are now kept in `docs/audit-evidence/`, scripts 01, 02 and `mongoose-version-bisect.sh`)
- **Tests executed:** four probes: (1) the plugin on scoped, unscoped and opt-out queries; (2) the same against Mongoose 9.7.2 and 9.12.3 in isolated installs; (3) populate under a corrected hook; (4) enumeration of all database calls
- **Results:** the plugin throws `next is not a function` on every query on both versions (TEN-01); populate on a scoped model would be refused once hooks work (TEN-02); no `aggregate`/`insertMany`; two `bulkWrite` sites, both scoped; four intentional cross-tenant reads; the break pre-dates my dependency update
- **Known limitations:** verified at the hook level; no HTTP request was run because no MongoDB is available here (VERIFICATION REQUIRED in Phase 1, M1.0)
- **Next steps:** Phase 1, M1.0 and M1.1

### Task 0.3: Authentication, authorization and API audit
- **Status:** COMPLETED
- **Files changed:** none
- **Tests executed:** runtime extraction of the real route table (47 endpoints) with instrumented middleware; comparison of 48 frontend calls with the table
- **Results:** 3 broken contracts and 2 uncalled endpoints (API-01); 22 tenant-scoped endpoints with no declared policy (RBAC-01); no pipeline-status endpoint (PROD-02); refresh token survives password change (SEC-02); no reset or verification (AUTH-01)
- **Known limitations:** the contract check matches literal URLs only

### Task 0.4: Queues, jobs and file processing audit
- **Status:** COMPLETED
- **Files changed:** none
- **Tests executed:** measurement of a cache read with the app's Redis options and no server; extraction of a 150 KB DOCX that expands to 150 MB with the app's own code
- **Results:** Redis outage leaves a cache read pending indefinitely (OPS-01); decompression bomb costs +360 MB RSS in about 1 s (SEC-03); the full file is stored in Redis and MongoDB (DATA-01); job lifecycle is non-idempotent (JOB-01)
- **Known limitations:** the 5 MB worst case (about 5 GB) is extrapolated, not run

### Task 0.4b: AI layer, RAG and agents audit
- **Status:** COMPLETED
- **Files changed:** none
- **Results:** retrieval is in-memory and used by one feature (RAG-01); no token budget (AI-01); no provenance persisted (AI-02); skill logic is a 5-role static map (AI-06); injection defense covers resume parsing only (AI-04); agent tools are tenant-bound and the loop is capped (strength)
- **Known limitations:** the post-hardening real-model injection measurement and the full real-model matching comparison were never completed (local model unavailable mid-run)

### Task 0.5: Frontend, tests, CI and documentation audit
- **Status:** COMPLETED
- **Files changed:** none
- **Tests executed:** import-graph reachability for both codebases; test coverage mapping by source file; documentation claims compared with code
- **Results:** `CoachingChatPage` unreachable (PROD-01); `Modal` unused; 0 unreachable backend files; domain modules untested (TEST-01); nginx sends no security headers (SEC-04); documentation claims exceed implementation (DOC-01)
- **Known limitations:** no browser run

### Task 0.6: Audit documents
- **Status:** COMPLETED
- **Files changed:** `docs/STAFF_ENGINEERING_AUDIT.md`, `docs/STAFF_ENGINEERING_ROADMAP.md`, `docs/TECHNICAL_DEBT.md`, `docs/RISK_REGISTER.md`, `docs/STAFF_TRANSFORMATION_PROGRESS.md` (all new)
- **Tests added / executed:** none (documentation only; no application code changed)
- **Results:** 46 findings (2 P0, 13 P1, 24 P2, 7 P3); 36 technical-debt entries; 28 risks (22 original; R-23 to R-28 added in the governance review). **Update 2026-11-29:** TEN-03 added after approval, so the audit now has 47 findings (2 P0, 14 P1, 24 P2, 7 P3); debt and risk counts are unchanged. **Update 2026-11-29 (later):** six more verified findings were added from an external review (API-04, SEC-07, PROD-04, API-05, API-06, DEP-02), so the audit now has 53 findings (2 P0, 15 P1, 26 P2, 10 P3; API-04 was reclassified P1 once the whole validation middleware was found to be a no-op)
- **Known limitations:** see the audit, section 11
- **Next steps:** review and approval; then Phase 1

### Task 0.7: Governance review of the Phase 0 documents
- **Type:** A + D
- **Status:** COMPLETED, **subject to approval** (not self-approving)
- **Files changed:** the five governance documents (corrections only, listed in the review), `docs/audit-evidence/` (new), `docs/PHASE_0_APPROVAL_REVIEW.md` (new). No application file changed.
- **Tests executed:** every evidence script re-run from the repository root; `10-governance-doc-check.js` (links, `file:line` references, ID integrity, traceability, risk scoring)
- **Results:** see `PHASE_0_APPROVAL_REVIEW.md`
- **Known limitations:** performed by the same agent that wrote the audit, so independence is limited; the review therefore relies on re-executable evidence rather than on judgment, and the user's approval is the independent check. The documents are not yet committed.
- **Next steps:** the user's decision on approval

---

## Phase 1: Backend correctness and architecture

| Milestone | Status | Notes |
| --- | --- | --- |
| M1.0 Integration harness | **COMPLETED** | Merged to `main` (PR #18, then PR #20). CI on `main`: run [46264011923](https://github.com/aditsharma14/AI-Carrer/actions/runs/46264011923) (push, `583fc71`), all five jobs green; integration job: 5 test files, 54 tests passed. See [`INTEGRATION_TESTING.md`](INTEGRATION_TESTING.md) |
| M1.1 Tenant safety net (TEN-01, TEN-02, TEN-03) | **COMPLETED** | Merged to `main` (PR #19, then PR #20). TEN-01, TEN-02 and TEN-03 **CLOSED 2026-12-04** by CI on `main`: run [46264011923](https://github.com/aditsharma14/AI-Carrer/actions/runs/46264011923) and run [47279969816](https://github.com/aditsharma14/AI-Carrer/actions/runs/47279969816). Details below |
| M1.2 UI/API contract (API-01, PROD-01) | **COMPLETED** (2026-12-04) | Run [47285617547](https://github.com/aditsharma14/AI-Carrer/actions/runs/47285617547) green on `main` (head `cbcd1ea`). Journey test, contract test (0 unmatched) and all five jobs passed |
| M1.3 Fast security and resilience fixes (SEC-01, SEC-03, OPS-01, plus API-04, SEC-07, API-05, API-06, PROD-04) | **COMPLETED** (2026-12-04) | Merged (`98c55bf`). The three gaps were closed by new tests that ran green on `main`: run [47281981341](https://github.com/aditsharma14/AI-Carrer/actions/runs/47281981341) (head `f253271`), all five jobs. See the M1.3 section |
| M1.4a Atomic multi-write operations (DATA-03) | **COMPLETED** (2026-12-04) | Run [47303801950](https://github.com/aditsharma14/AI-Carrer/actions/runs/47303801950) green on `main` (head `b9844b3`) |
| M1.4b Job lifecycle (JOB-01) | **COMPLETED** (2026-12-04) | Run [47318059256](https://github.com/aditsharma14/AI-Carrer/actions/runs/47318059256) green on `main` (head `e0b1e7e`) |
| M1.5 Sessions (SEC-02, plus AUTH-02, AUTH-03, SEC-06) | **COMPLETED** (2026-12-04) | Run [47323274717](https://github.com/aditsharma14/AI-Carrer/actions/runs/47323274717) green on `main` (head `e316a19`). See the M1.5 section |
| Authorization (RBAC-01, AUTH-04) | **COMPLETED** (2026-12-04) | Run [47321225869](https://github.com/aditsharma14/AI-Carrer/actions/runs/47321225869) green on `main` (head `a549884`) |
| Limits and headers (SEC-04, SEC-05, PDF limits) | **COMPLETED** (2026-12-04) | Run [47341461510](https://github.com/aditsharma14/AI-Carrer/actions/runs/47341461510) green on `main` (head `f7a4100`) |
| Code health (DEBT-01, DOC-01, AUD-01 partial) | **COMPLETED** (2026-12-04) | Run [47342856388](https://github.com/aditsharma14/AI-Carrer/actions/runs/47342856388) green on `main` (head `f1986dc`) |
| M1.6 File handling (DATA-01) | **COMPLETED** (2026-12-04) | Run [47318888406](https://github.com/aditsharma14/AI-Carrer/actions/runs/47318888406) green on `main` (head `71aba3c`) |

**Phase 1 is complete only when every exit criterion in the roadmap is met with CI evidence.** TEN-01, TEN-02 and TEN-03 are closed (2026-12-04, evidence in the M1.1 section); Phase 1 remains IN PROGRESS until the other exit criteria are met.

### Milestone M1.1: Tenant safety net (TEN-01, TEN-02)
- **Type:** B (implementation)
- **Status:** COMPLETED (2026-12-04). **TEN-01: CLOSED. TEN-02: CLOSED. TEN-03: CLOSED.** (Previously VERIFICATION REQUIRED until the CI evidence below existed.)
- **Branch:** `m1.1-tenant-safety-net`, from `m1.0-integration-harness` at `fb839b5` (PR #18 was open, not merged, on 2026-11-29). Local commits only; push and PR not yet authorized.
- **Files changed:** `backend/src/plugins/tenantScope.plugin.js` (hooks throw instead of calling `next`; guards added for `findOneAndReplace`, `replaceOne`, `distinct`, `bulkWrite`, `insertMany`, `aggregate`); `backend/src/modules/resumes/resume.repository.js` (populate carries `match: { orgId }`); `backend/test/tenantScopePlugin.test.js` and `backend/test/populateScoping.test.js` (new); `backend/test/integration/tenant.test.js` (M1.0 transition done); `backend/test/integration/tenantPlugin.test.js` and `isolation.test.js` (new); `backend/test/integration/support/factories.js` (`insertRaw`, `seedTenantData`); this file, [`INTEGRATION_TESTING.md`](INTEGRATION_TESTING.md), [`RISK_REGISTER.md`](RISK_REGISTER.md) (R-01 status), `audit-evidence/README.md` (re-run results)
- **Tests added:** 66 unit tests (62 plugin, 4 populate-scoping); 36 integration tests (19 per-method plugin checks, 17 in the isolation matrix). 4 integration tests converted from `it.fails` to `it`; 5 known-defect tests deleted as prescribed
- **Tests executed (2026-11-29, Windows 11, Node 24.16.0):**
  - unit suite `npm test`: **executed and passed**, 27 files, 228 tests (162 before M1.1, plus 66)
  - written first, against the unfixed code: **failed as expected**, 38 of 62 plugin tests failed (`next is not a function`), and the populate-scoping test reported `resume.repository.js:28`
  - integration suite: **not executed** (no MongoDB or Docker on this machine). `vitest list` collects all 54 integration tests, so the files load; whether they pass is unknown until CI runs them
  - `npm run eval:check`: executed and passed (no regression; M1.1 touches no AI code)
  - evidence probe 01: re-run; scoped and opt-out queries now reach the driver, unscoped is refused with the original message. Probe 02: re-run, unchanged (it tests its own corrected copy)
  - backend lint: not applicable (the backend has no linter configured); frontend untouched
- **Known limitations:** `aggregate` checks only the first stage, so a `$lookup` or `$unionWith` into another scoped collection must scope itself (review rule in [`INTEGRATION_TESTING.md`](INTEGRATION_TESTING.md)). `bulkWrite`, `insertMany` and `aggregate` have no opt-out by design. `save()` and `create()` rely on `orgId: required` in every scoped schema rather than a hook. Two cross-tenant attempts answer 204 or 200 with no effect rather than 404 (recorded in the matrix, not changed here).
- **Closure evidence (2026-12-04), read from the job logs, not inferred from the green tick:**
  - Run [46264011923](https://github.com/aditsharma14/AI-Carrer/actions/runs/46264011923): `push` to `main`, head `583fc71` (merge of PR #20, which carries M1.0 and M1.1). Job "Integration tests (real MongoDB and Redis)" = success. Log: `tenantPlugin.test.js (19 tests)`, `isolation.test.js (17 tests)`, `auth.test.js (7 tests)`, `tenant.test.js (5 tests)`, `harness.test.js (6 tests)`; **`Test Files  5 passed (5)`**, **`Tests  54 passed (54)`**.
  - Run [47279969816](https://github.com/aditsharma14/AI-Carrer/actions/runs/47279969816): `push` to `main`, merge commit `98c55bf` (M1.3). Same job = success, same five files and counts: **`Test Files  5 passed (5)`**, **`Tests  54 passed (54)`**.
  - No `it.fails`, `.skip` or `.todo` in `backend/test/integration` at `583fc71` (`git grep`; the only matches are two comments in `tenant.test.js` describing the old state), so these ran as ordinary tests.
  - The closure rule (merged to `main`; named regression tests exist; integration job green on `main` against real MongoDB) is met for all three findings. TEN-02 end to end: `isolation.test.js` requests `GET /resumes/:id` through the populate; TEN-03: `tenant.test.js` resolves a tenant and calls `GET /organizations/settings`.
  - The 403 error lines in the log are the expected cross-tenant refusals the tests assert.
- **First CI run (PR #19) found a second defect that TEN-01 had masked:** `tenant.middleware.js` used `String(membership.orgId)`, but `findActiveByUserId` populates `orgId`, so the tenant id was the printed Organization document, not an id. Every tenant-scoped request then failed with a CastError (400), and `X-Org-Id` matching never succeeded. Fixed in the middleware (`membership.orgId?._id ?? membership.orgId`) with `test/tenantMiddleware.test.js` (2 of its 4 tests fail against the old code; unit suite now 28 files, 232 tests). This is a real application defect, found only because a real database exposed it; it is now recorded in the audit as **TEN-03** (P1, added 2026-11-29).
- **Next steps:** none for M1.1.

### Milestone M1.3: Fast security and resilience fixes
- **Type:** B (implementation)
- **Status:** COMPLETED (2026-12-04). Merged to `main` (`98c55bf`, PR #22 MERGED; CI run [47279969816](https://github.com/aditsharma14/AI-Carrer/actions/runs/47279969816) green). The three test gaps recorded at merge were closed on `main` by run [47281981341](https://github.com/aditsharma14/AI-Carrer/actions/runs/47281981341) (head `f253271`, all five jobs green).
- **Authorization:** 2026-11-29 (the user accepted the recommendations: M1.3 before M1.2, with five small verified defects folded in). Local commits only; push and PR to be authorized after PR 20 merges, so the new PR is based on `main` (stacking caused the PR 19 mistake).
- **Branch:** `m1.3-fast-fixes`, from `m1.0-integration-harness` at `727da3b` (which holds M1.1).
- **Commits (all aditsharma14):** docs for D2, D3 and six findings; SEC-01 `5be98be`; SEC-03 `f1f529d`; OPS-01 `270bdcb`; API-04 `7332e96`; SEC-07 `b8847f8`; API-05 `7052fb9`; API-06 `b585e72`; PROD-04 `dd1cbf6`.
- **What changed:** production refuses weak, identical or placeholder JWT secrets (new `config/secrets.js`; compose defaults lengthened so the stack and CI smoke test still start). DOCX extraction streams and stops at 10 MB, rejects more than 2000 entries, and every extraction has a 30 s bound. Redis cache connection fails fast; the AI cache is fail-open; enqueueing is bounded and answers 503, marking the `AiJob` failed. The validation middleware now actually validates (see API-04: it checked nothing before) and applies parsed values. Job search escapes regex input. A bad cursor is a 400. A deleted candidate shows "Former candidate". The fabricated testimonials and their component are removed.
- **Tests added:** 48 backend unit tests: 6 (secrets), 6 (DOCX limits), 13 (Redis resilience), 10 (validation), 5 (job search), 7 (cursor), 1 (candidate list).
- **Tests executed (2026-11-29, Windows 11, Node 24.16.0):**
  - backend unit suite: **executed and passed**, 35 files, 280 tests (232 before M1.3, plus 48)
  - frontend: lint **executed** (0 errors, 1 existing warning), 31 of 31 tests **passed**, production build **succeeded**; not checked in a browser
  - evidence scripts re-run: 07 (ioredis defaults still pending after 5000 ms; the app's cache options reject in 0 ms), 08 (the app rejects the 150 KB / 150 MB bomb with a 400 in about 100 ms and about 30 MB RSS growth, against about 290 MB and 0.9 s for the old behaviour), 09 (production boot rejects weak secrets with a clear message), governance check
  - integration suite: **not executed** (no MongoDB or Docker here). The new validation behaviour touches every validated route, so the first CI run is the real test of it
- **Known limitations:** the PDF path has no decompression or page limit of its own; the timeout cannot interrupt CPU-bound PDF parsing. A command already sent to a stalled Redis may complete after the enqueue timeout, so a job marked failed could still run once; the sweeper and idempotency work is M1.4a and M1.4b. The secrets check cannot measure entropy. The compose fallback secrets are public. Enabling validation means any client sending a body that breaks a route's schema now gets 400; the frontend was compared with the schemas by reading, not run.
- **Gap closure, read from the job logs of run [47281981341](https://github.com/aditsharma14/AI-Carrer/actions/runs/47281981341):**
  - **OPS-01** (`test/integration/redisDown.test.js`, own config and script, last CI step, refuses to run without `INTEGRATION_ALLOW_REDIS_SHUTDOWN=1`): the test sends `SHUTDOWN NOSAVE` to the Redis service mid-run. Log: `redisDown.test.js (5 tests)`, `Test Files  1 passed (1)`, `Tests  5 passed (5)`. It asserts control (Redis up: `/ready` 200, match computed, ATS request 202 and queued), then with Redis down: `/health` 200, `/ready` 503 with only the redis check failing, an AI cache miss answered 200 in under 5 s, an enqueue answered 503 `SERVICE_UNAVAILABLE` in under 5 s, and its AiJob marked failed. **The repository's failure status is `failed_needs_review`, not `failed`;** that is what is asserted. Both Redis connections are observed leaving `ready` before the assertions.
  - **API-04** (`test/integration/validation.test.js`): empty body, a short password and an unknown role on signup are each refused 400 `BAD_REQUEST` with the Zod issue paths naming the field, and no user, organization or membership is created; a valid-signup control returns 201; login and createJob refuse an empty body. Log: `validation.test.js (6 tests)`. **Limit:** no production route takes a numeric query parameter, so "a numeric query arrives as a number" is shown by mounting the real `validate` middleware, unchanged, on a throwaway Express 5 route over real HTTP, not through an application route.
  - **PROD-04** (`frontend/src/features/public/LandingPage.test.jsx`): renders the real landing page and asserts the removed names, roles, quotes, the word "testimonial", blockquotes and attributed quotations are absent. Log: `LandingPage.test.jsx (2 tests)`. It failed as expected when a testimonial line was inserted (mutation, reverted).
  - Integration job on `main`: main run `Test Files  6 passed (6)`, `Tests  60 passed (60)` (54 before, plus 6 validation); then the Redis step `Test Files  1 passed (1)`, `Tests  5 passed (5)`. Frontend `Tests  33 passed (33)`; backend unit `Tests  280 passed (280)`.
- **Finding status:** OPS-01, API-04 and PROD-04 closed by the tests above. SEC-01, SEC-03, SEC-07, API-05 and API-06 are closed by their unit tests, which run in the `Backend tests` job on `main` (280 of 280, same run); the milestone's own rule asked for no more than that for them.
- **Next steps:** M1.2.

### Milestone M1.2: UI/API contract (API-01, PROD-01)
- **Type:** B (implementation)
- **Status:** COMPLETED (2026-12-04). Landed directly on `main`; CI run [47285617547](https://github.com/aditsharma14/AI-Carrer/actions/runs/47285617547) (head `cbcd1ea`) green on all five jobs. An earlier run, 47285149783, failed on the journey test and was fixed forward (see below).
- **Commits (all aditsharma14):** `8af9b50` resume PATCH/DELETE; `585e271` pipeline status; `0199469` job `status` fix; `8269d79` journey and contract tests; `0e12e1a` frontend resume upload/create/edit/delete; `48ee89f` coach route and nav; `d0d93bb` recruiter pipeline control; `2c92296` Apply button; `cbcd1ea` matching with no file text.
- **What changed:** PATCH `/resumes/:id` writes a new ResumeVersion (title-only edits write none; 409 while parsing). DELETE returns 409 while an application points at the resume. PATCH `/jobs/:jobId/applications/:applicationId/status` follows a transition map (applied to screening or rejected, screening to interviewing or rejected, interviewing to offered or rejected, offered to hired or rejected; hired and rejected are final), compare-and-set, with `statusHistory` and an `application.status_changed` audit entry, behind `candidate:*`. The ranked list and candidate detail now carry `applicationId` and `status`. Frontend: upload posts `/resumes/upload` (field `resume`), manual create posts `/resumes`, edit and two-step delete, Apply button (applied, 409 and no-resume states), the `/app/coach` route and nav entry, and a status control on the recruiter views.
- **Defects found on the way:** POST `/jobs` dropped `status`, so every job was a draft (fixed `0199469`); a resume with no file text gave a 500 in matching because `rawText` was null (fixed `cbcd1ea`, `resumeTextForMatching`); `CoachingChatPage.jsx` was a 0-byte file (written, now tested).
- **Tests (CI run above):** integration job `Test Files  9 passed (9)`, `Tests  101 passed (101)`, including `journey.test.js` (9), `pipeline.test.js` (19), `resumeEdit.test.js` (13); Redis-down step 1 file, 5 tests; backend unit 40 files, 319 tests (includes `uiApiContract.test.js`, which walks the real route table: 0 unmatched frontend calls); frontend 14 files, 65 tests, lint 0 errors, build OK. Local before push: backend 319, frontend 65, `eval:check` no regressions, governance check exit 0. Afterwards a `CoachingChatPage` test file was added (6 tests; frontend now 15 files, 71 tests locally).
- **Finding status:** API-01 and PROD-01 closed by the contract test, the journey test and the coach page test, green in CI on `main`.
- **Known limitations:** integration tests ran only in CI, never locally. Whether the seeker already applied is learned only on click (no endpoint to ask first). The frontend pipeline map is a copy, guarded by a backend test. `hiring_manager` cannot change statuses (no `candidate:*`), by design. The UI was not exercised in a browser; it is covered by unit tests and the build.
- **Next steps:** M1.4a.

### Milestone M1.4a: Atomic multi-write operations (DATA-03)
- **Type:** B (implementation)
- **Status:** COMPLETED (2026-12-04). Landed directly on `main`; CI run [47303801950](https://github.com/aditsharma14/AI-Carrer/actions/runs/47303801950) (head `b9844b3`) green on all five jobs, including the full-stack compose smoke test against the new replica-set MongoDB.
- **Commits (all aditsharma14):** `032e527` transactions; `3bde3eb` sweeper and deterministic BullMQ job id; `b9844b3` compose replica set.
- **What changed:** `lib/transaction.js` wraps `mongoose.connection.transaction`; repositories take an optional `{ session }` last. Atomic now: signup (user, organization, membership, refresh hash), apply (application and `applicantCount`), manual resume create (resume, version, pointer), resume edit (rename, new version, pointer), resume delete (resume and versions). Enqueue and audit stay outside the transaction. The pipeline status change needed no transaction: status and `statusHistory` are already set by one compare-and-set `findOneAndUpdate`. A sweeper in the worker process (`queue/sweeper.js`, every 60 s, rows queued over 5 min) re-adds stranded `queued` AiJobs; BullMQ job ids are `ai-<aiJobId>`, so adding twice runs once. `docker-compose.yml` runs MongoDB as a single-node replica set with a healthcheck that initiates it (TD-29).
- **Tests (CI run above):** integration job `Test Files  11 passed (11)`, `Tests  114 passed (114)` (101 before; plus `atomicWrites.test.js` 10 and `sweeper.test.js` 3); Redis-down step `Tests  5 passed (5)`; backend unit `Test Files  41 passed (41)`, `Tests  323 passed (323)`. Failure injection: a later step is forced to throw and the native driver proves signup leaves no user, organization or membership; apply leaves no application and no counter change; manual create leaves no resume or version; edit leaves no extra version and no rename; delete leaves resume and versions; each has a success-path test. Sweeper: an old queued AiJob with no BullMQ job is enqueued once, a second run (and two simultaneous runs) add nothing. Local: backend 323 passed, frontend lint 0 errors, 71 tests, build OK, `eval:check` no regressions; integration tests not executed locally (no MongoDB or Redis).
- **Finding status:** DATA-03 closed by the failure-injection and sweeper tests above, green in CI on `main`. TD-06 and TD-29 paid down. R-08 closed (see `RISK_REGISTER.md`).
- **Known limitations:** the sweeper re-adds a row after 5 min even if the cause was a deliberate pause of the queue (harmless: the id deduplicates). A BullMQ job removed after its retention window while the AiJob is still `queued` would be re-added; the AiJob state machine that prevents this is M1.4b. `docker compose` was not run locally (no Docker here); the compose smoke test in CI is its evidence.
- **Next steps:** M1.4b.

### Milestone M1.4b: Job lifecycle (JOB-01, DEBT-01)
- **Type:** B (implementation)
- **Status:** COMPLETED (2026-12-04). Landed directly on `main`; CI run [47318059256](https://github.com/aditsharma14/AI-Carrer/actions/runs/47318059256) (head `e0b1e7e`) green on all five jobs on the first attempt.
- **Commits (all aditsharma14):** `94f5b90` `runAiJob`, state machine, payload version; `e0b1e7e` processors migrated and idempotent writes (the first commit alone leaves the processors calling removed repository methods, so the two were pushed together).
- **What changed:** `queue/runAiJob.js` replaces the lifecycle copied into the five AI processors. AiJob transitions are compare-and-set (`claim`, `complete`, `release`, `markFailed`); a duplicate delivery of a finished job is acknowledged and redoes nothing; a job held by another delivery is left alone until its 10-minute lease (`AI_JOB_LEASE_MS`) expires; failure is recorded only on the final attempt (an earlier failure returns the row to `queued` with the message in `lastError`, which the API does not report). BullMQ job ids are `ai-<aiJobId>` (from M1.4a). Idempotent side effects: `ResumeVersion.sourceAiJobId` and `InterviewSet.sourceAiJobId` (unique, partial), `Notification.dedupeKey` (unique per user, partial); analytics aggregation was already a pure overwrite. Every payload carries `v` (`queue/payload.js`); a worker given an unknown version fails the AiJob with a clear message and does not retry; a payload without `v` counts as version 1.
- **Tests (CI run above):** integration job `Test Files  12 passed (12)`, `Tests  126 passed (126)` (114 before; plus `jobLifecycle.test.js`, 12); Redis-down step `Tests  5 passed (5)`; backend unit `Test Files  42 passed (42)`, `Tests  339 passed (339)` (plus `runAiJob.test.js`, 16, each decision with the repository stubbed). Real-database tests: a parse that fails after saving its version is polled as `queued`, never `failed_needs_review`, and its retry gives one version with one parse call; failing all three attempts records failure only on the last and marks the resume failed; a duplicate delivery has no side effect (no parse, no second version, one notification, `attempts` unchanged); illegal transitions return null and leave the row unchanged; two simultaneous claims give one winner; a live lease blocks and an expired one is taken over; an unknown payload version fails cleanly with no work done; adding the same job twice leaves one job on the queue; a duplicate-key error from a racing delivery is the unique index working. Local: backend 339 passed, frontend lint 0 errors and 71 tests, build OK, `eval:check` no regressions; integration tests not executed locally.
- **Finding status:** JOB-01 and DEBT-01 closed by the tests above, green in CI on `main`. TD-04 paid down. R-07 closed (see `RISK_REGISTER.md`).
- **Known limitations:** an attempt that fails before it saves anything still repeats its LLM call on the next attempt (at most 3 attempts); only the duplicate and partial-success repeats are removed. A job queued by the old API and finished by the new worker (or the reverse) is handled for version 1 only. A finished-but-unrecorded result after a lease takeover is logged, not reconciled. The frontend still treats `queued` as "waiting" (it never sees a retry as failure now, but it has no "retrying" state). The `failed_needs_review` AiJob cannot be retried from the UI (JOB-02).
- **Next steps:** M1.6.

### Milestone M1.6: File lifecycle (DATA-01)
- **Type:** B (implementation)
- **Status:** COMPLETED (2026-12-04). Landed directly on `main`; CI run [47318888406](https://github.com/aditsharma14/AI-Carrer/actions/runs/47318888406) (head `71aba3c`) green on all five jobs on the first attempt.
- **Commits (all aditsharma14):** `3d50903` UploadedFile, service and processor; `91a05c5` AiJob 30-day TTL; `71aba3c` integration tests.
- **What changed:** an upload is stored once in a tenant-scoped `UploadedFile` collection (`orgId`, `ownerUserId`, `mimetype`, `size`, `data`, `expiresAt`) with a TTL index (`expireAfterSeconds: 0`, `expiresAt` = creation + 24 h as a backstop). `requestUpload` saves the resume and its file in one transaction and enqueues only `{ resumeId, userId, fileId, mimetype, v }`; if the queue refuses the job the file is deleted and the resume marked failed. The resume-parse processor reads the file by id, parses it, and deletes it once the version is saved (decision D3); the file is also deleted on the final failure, and kept between retried attempts. A missing or expired file fails the job at once with a clear message. A job queued before the change, still carrying `fileBuffer`, is parsed with a warning. `AiJob` rows now expire after 30 days (TTL index on `expiresAt`, decision D3). `AiJob.result` never held bytes or raw text.
- **Tests (CI run above):** integration job `Test Files  13 passed (13)`, `Tests  135 passed (135)` (126 before; plus `fileLifecycle.test.js`, 9); Redis-down step `Tests  5 passed (5)`; backend unit `Test Files  42 passed (42)`, `Tests  339 passed (339)`. Real database and Redis: after an upload the queue job (read back from Redis) and the `AiJob` payload hold a file id and no string over 200 characters (a base64 copy of even the test DOCX is over 800); the file is gone after the processor finishes and the result holds no bytes or raw text; a retried failure keeps the file and the final failure deletes it; an expired file fails the job at once; the legacy base64 payload still parses; a queue refusal cleans up; both TTL indexes are read from `collection.indexes()` with `expireAfterSeconds` 0, and the 24 h and 30 day expiry values are checked on real rows; tenant B can neither read nor delete tenant A's file, and an unscoped read is refused by the tenant plugin. Local: backend 339 passed, frontend lint 0 errors and 71 tests, build OK, `eval:check` no regressions; integration tests not executed locally.
- **Finding status:** DATA-01 closed by `fileLifecycle.test.js`, green in CI on `main`. TD-05 paid down. **R-06 stays Open**: deletion and export of personal data (DATA-02, M5.7) are still missing.
- **Known limitations:** the TTL deletion itself is not observed: MongoDB's TTL monitor runs about once a minute and cannot be triggered, so the tests check the index definition and the stored `expiresAt`, not the removal. `AiJob` rows created before this change have no `expiresAt` and never expire (no backfill); old `AiJob` documents still hold their `fileBuffer`, and BullMQ jobs queued before the change still carry it until they run. `ResumeVersion.rawText` (the extracted text) is kept indefinitely, as before; it is covered by DATA-02. Files held by the AI provider during parsing, and database backups, are outside this change.
- **Next steps:** M1.5 (sessions) is not authorized; DATA-02 (deletion and export) is M5.7.

### Milestone M1.5: Sessions (SEC-02, AUTH-02, AUTH-03, SEC-06)
- **Type:** B (implementation). Group 2 of the task "Authorization, sessions and code health".
- **Status:** COMPLETED (2026-12-04). Landed directly on `main`. The first push (run [47322708602](https://github.com/aditsharma14/AI-Carrer/actions/runs/47322708602)) failed one integration test: the login-sameness test compared whole error bodies including the per-request `requestId`, which always differs (a test bug; the server behaviour was right). One fix-forward commit (`e316a19`) made it ignore `requestId`; run [47323274717](https://github.com/aditsharma14/AI-Carrer/actions/runs/47323274717) is green on all five jobs.
- **Commits (all aditsharma14):** `879ccc3` sessions (model, repository, service, auth middleware, cookie, CSRF header, validation); `e5ad6b0` frontend (header, log out of all devices, sign out after a password change); `d7ba49a` tests; `e316a19` test fix.
- **What changed:** a `Session` collection replaces `User.refreshTokenHash` (removed): one row per device with a family id, the sha256 of the current refresh token, a device label, `lastUsedAt`, `revokedAt` and a TTL on its expiry. A refresh rotates the token by compare-and-set; presenting a token that verifies but no longer matches revokes the whole family. Access and refresh tokens carry the session id (`sid`); `authenticate()` accepts a token only while its session is active (cached `SESSION_CACHE_TTL_MS`, default 10 s, cleared at once by a revoke in the same process). A password change revokes every session; logout revokes only the current one; new `POST /auth/logout-all`. Tokens are signed and verified with HS256 only and the access token no longer carries the email (SEC-06); passwords are capped at 72 bytes with a 400 (SEC-06). Login compares against a dummy bcrypt hash for an unknown email, signup hashes before it checks and answers with a generic conflict, and an invite for an address with no account answers like one for an account (AUTH-02). The refresh cookie is `Path=/api/v1/auth` and refresh, logout and logout-all require `X-Requested-With` (AUTH-03); the axios client sends it.
- **Migration:** nothing to run. Old refresh tokens name no session and old access tokens carry no `sid`, so every user signs in once after the deploy. The old `refreshTokenHash` left on user documents is never read.
- **Tests (CI run above):** integration job `Test Files  15 passed (15)`, `Tests  174 passed (174)` (154 before; plus `sessions.test.js`, 20 tests); Redis-down step `Tests  5 passed (5)`; backend unit `Test Files  45 passed (45)`, `Tests  380 passed (380)`; frontend `Test Files  16 passed (16)`, `Tests  73 passed (73)`. Over real HTTP: the access token names a session and has no email; two devices refresh independently and logging one out leaves the other; log out everywhere; replaying a rotated token revokes its family (the holder of the new token is signed out too) and leaves another device alone; a password change ends all sessions; refresh, logout and logout-all without the header give 403 and change nothing; HS384 and `alg:none` tokens are refused; a 72-byte cap counted in bytes; login gives the same status, code and message for a known and an unknown email, with median times within 0.5x to 2x (about 0.01x before); an invite answers the same for both.
- **Finding status:** SEC-02, AUTH-03 and SEC-06 **closed** by `sessions.test.js`, green in CI on `main`. AUTH-02 **closed for login timing and body and for invite; the signup conflict stays open**: a 409 still differs from a 201, and closing that needs email verification (AUTH-01, not built).
- **Known limitations:** a refresh that races another use of the same token counts as reuse and revokes the family. Access-token revocation on another API instance lags by up to `SESSION_CACHE_TTL_MS`. The timing assertion is a generous band, not a proof of constant time. Seeded users in the integration tests get a Session row directly (they never log in over HTTP).
- **Next steps:** AUTH-01 (email verification, password reset).

### Task: Authorization, limits and code health (RBAC-01, AUTH-04, SEC-04, SEC-05, DEBT-01, DOC-01, AUD-01 partial)
Landed directly on `main` in three groups, each CI-verified before the next.

**Group 1, authorization (RBAC-01, AUTH-04).** Commits `c2bbc64`, `1ed9b95`, `a549884`; run [47321225869](https://github.com/aditsharma14/AI-Carrer/actions/runs/47321225869) green on all five jobs on the first attempt.
- **What changed:** capabilities are matched segment by segment, never with `startsWith`; a trailing `*` matches the remaining segments and a trailing `:own` is a scope qualifier. Every route declares one of `requirePermission`, `requireRole`, `selfScope(reason)` or `publicRoute(reason)`; `test/routePolicy.test.js` loads the real route table and fails, listing the routes, for any that does not (and is shown to fail for a new unprotected route). `GET /ai-jobs/:jobId` is visible only to its creator or an `org_admin`; anyone else gets 404. `X-Org-Id` is required when a user has more than one membership (400), otherwise the single membership is used; memberships are cached per user for `TENANT_CACHE_TTL_MS` (default 10 s) and invalidated by membership writes.
- **Tests (CI run above):** integration `Test Files  14 passed (14)`, `Tests  154 passed (154)` (plus `authorization.test.js`: AI-job scope, a role-by-route table against the real database); Redis-down `Tests  5 passed (5)`; backend unit `Test Files  44 passed (44)`, `Tests  377 passed (377)` (plus `routePolicy.test.js`, `tenantCache.test.js`); frontend `Test Files  15 passed (15)`, `Tests  71 passed (71)`.
- **Finding status:** RBAC-01 and AUTH-04 **closed**. `docs/audit-evidence/03-route-table.js` went from 30 routes with no policy marker to 0 (28 `self`, 3 `public`, the rest named permissions or roles); script 09 now reports `candidate:viewall` and `candidate:view:other` as false (they were true).
- **Known limitations:** `selfScope` is a declaration that the service enforces ownership; the route-policy test checks the declaration exists, and the isolation and role tests check the behaviour. The membership cache is per user, not per token.

**Group 3, limits and headers (SEC-05 rate limiting, SEC-04 headers, PDF limits).** Commits `e5d0bbd`, `0759796`, `ed240f5`, `e8b1098`, `f7a4100`; run [47341461510](https://github.com/aditsharma14/AI-Carrer/actions/runs/47341461510) green on all five jobs. The first push (run [47339097819](https://github.com/aditsharma14/AI-Carrer/actions/runs/47339097819)) failed two checks, both faults in the new tests and not in the product: `rateLimitShared` counted its first requests before the cache connection was ready, and the CI headers step ended its loop on a `grep` whose exit status 1 was the good case. One fix-forward commit (`f7a4100`) fixed both. **Labelling note:** the first three commit messages call the rate limiter SEC-04 and the headers and PDF work SEC-05; per the audit, SEC-05 is the rate limiter and SEC-04 the headers, and the PDF limits extend SEC-03. Published history was not rewritten; the code and this file use the audit's IDs.
- **What changed:** `RedisRateLimitStore` keeps rate-limit counters in Redis on the existing ioredis connection (one Lua script increments and sets the expiry together; no new package), so the limit holds across API instances. It fails open with a warning (at most one per 30 s) when Redis is unreachable. The general limiter ran before authentication and could only key on IP; it is now two passes: tier `ip` (600/min per address, `RATE_LIMIT_IP_MAX`) in `app.js`, and tier `general` (120/min per tenant + user) at the end of `resolveTenant()` or on the few authenticated routes with no tenant (the route-policy test fails for an authenticated route with neither). `auth` and `aiHeavy` keep their tiers; password change now sits under `auth`. `RATE_LIMIT_STORE=memory` selects the in-process store (the default under `NODE_ENV=test`). `nginx.conf` includes `security-headers.conf` in every location (nginx does not inherit `add_header` into a location that sets its own): nosniff, `X-Frame-Options: DENY`, a referrer policy, a permissions policy and a CSP (`default-src` and `script-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `connect-src 'self'` plus the API origin, which the Dockerfile renders from `VITE_API_URL`; fonts from Google Fonts; `'unsafe-inline'` for styles only). A PDF is refused with a 400 over 20 pages or 200,000 extracted characters.
- **Tests (CI run above):** integration `Test Files  16 passed (16)`, `Tests  178 passed (178)` (plus `rateLimitShared.test.js`, 4: two Express apps with separate limiters and stores over one real Redis share one budget, keyed by tenant + user, with an expiry, and a 429 with `Retry-After`); Redis-down `Tests  6 passed (6)` (plus a Redis-backed limiter that lets requests through quickly with Redis stopped); backend unit `Test Files  48 passed (48)`, `Tests  397 passed (397)` (plus `redisRateLimitStore`, `pdfLimits`, `webHeaders`); frontend `Test Files  16 passed (16)`, `Tests  73 passed (73)`. The smoke job's new step "Security headers on the web container" curls the running container for `/`, `/healthz`, an asset path that 404s and a SPA route, and failed the first push until its script was fixed.
- **Finding status:** SEC-05 (rate limiting) and SEC-04 (headers) **closed**; the PDF limit lifts the M1.3 limitation on SEC-03. TD-24 and TD-26 paid down.
- **Known limitations:** while Redis is down the limits are not enforced (fail open, by decision). The first requests after a process starts may pass before its Redis connection is ready. The CSP was checked by headers and rules, not by loading the app in a browser: a real browser run could find a blocked resource. HSTS is not set in the container (TLS ends at the proxy in front). `check:deployment` does not yet read the headers (roadmap M7.4).

**Group 4, code health (DEBT-01, DOC-01, AUD-01 partial).** Commits `8a9d139`, `0733672`, `cdc7188`, `44521eb`, `f1986dc`; run [47342856388](https://github.com/aditsharma14/AI-Carrer/actions/runs/47342856388) green on all five jobs on the first attempt.
- **What changed:** backend ESLint (flat config: recommended plus `no-unused-vars` and `no-shadow`) with a CI step that fails on any error; it found 12, all fixed. New devDependencies only: `eslint` and `@eslint/js` (same majors as the frontend) and `globals`; nothing in production. One `KNOWN_SKILLS` list (`lib/knownSkills.js`) replaces two identical copies; the mock-interview ownership check is one `getOwnedSession`. `docs/ARCHITECTURE.md` has a status table (built, partly built, planned) and status notes at §6, §11.1, §11.3 and §11.4; the `resumeParser.v2` header no longer claims the prompt version is stored on every AiJob (it is only logged). Audit entries added for `auth.login`, `auth.password_changed`, `auth.logout_everywhere`, `candidate.list_viewed`, `candidate.viewed` and `resume.deleted` (`AuditLog.orgId` is now optional, null for account-level events); `member.invited`, `member.removed`, `org.settings_updated` and `application.status_changed` already existed.
- **Tests (CI run above):** backend job runs `npm run lint` (exit 0), then unit `Test Files  48 passed (48)`, `Tests  397 passed (397)`; integration `Test Files  17 passed (17)`, `Tests  187 passed (187)` (plus `audit.test.js`, 9: one test per audited action over real HTTP, that a failed sign-in, a refused password change and a 404 candidate are not recorded, and that a failing audit store does not fail the request); Redis-down `Tests  6 passed (6)`; frontend `Test Files  16 passed (16)`, `Tests  73 passed (73)`.
- **Finding status:** DEBT-01 **closed** (resume ownership in `getOwnedResume`, job lifecycle in `runAiJob` since M1.4b, the two remaining proven duplicates, and a lint gate). DOC-01 **closed for `ARCHITECTURE.md` and the prompt header**; other documents and claims outside the repository were not re-audited. AUD-01 **partly closed**: the actions listed above are recorded and tested. Still open: no endpoint changes a member's role, so there is nothing to audit; job edits are not audited; nothing reads the log (the admin read endpoint in the audit's solution); the suggested `{ orgId, action, createdAt }` index was not added (an `{ actorUserId, createdAt }` index was).
- **Known limitations:** only duplicates that were identical were removed (the coaching and learning ownership checks differ in message and source and were left). The backend lint config is deliberately small; rules beyond these were not evaluated.

### Task: Production-shaped retrieval (RAG-01, PERF-01 part, AI-05 part)
Landed directly on `main` in three groups, each CI-verified before the next. No new runtime dependency and no new service.

**Group 1, persisted embeddings and a vector store.** Commits `f502455`, `647cf7d`, `8b56649`; run [47366157176](https://github.com/aditsharma14/AI-Carrer/actions/runs/47366157176) green on all five jobs on the first attempt.
- **What changed:** tenant-scoped `Embedding` collection; `embed-resume-version` and `embed-job` AI jobs on `runAiJob`, enqueued when a version or job is created or edited; a `VectorStore` interface with a MongoDB implementation (tenant pre-filter, exact cosine in the application, hard cap `VECTOR_SEARCH_MAX_CANDIDATES`); `scripts/backfill-embeddings.js`; ADR 0009 with the measured size, from `scripts/measure-vector-search.js`, raw result in `docs/measurements/vector-search-2026-12-04.json`.
- **Tests (CI run above):** backend unit `Test Files  48 passed (48)`, `Tests  397 passed (397)`; integration `Test Files  18 passed (18)`, `Tests  211 passed (211)`, which includes `embeddings.test.js` (24: the store contract, tenant isolation including the cross-tenant path, an idempotent embed job under duplicate delivery and retry, a model change leaving old vectors unused and the backfill replacing them, owner deletion deleting its vectors).
- **Measured (local, not CI):** median search over one tenant's chunks, 768 dimensions, exact cosine, single local mongod on the same machine as the script: 29 ms at 1,000, 92 ms at 5,000, 424 ms at 20,000 (p95 60, 119, 542 ms). Not measured against Atlas Vector Search.

**Group 2, retrieval used by the product.** Commits `0f50716`, `a5fa197`; run [47367893322](https://github.com/aditsharma14/AI-Carrer/actions/runs/47367893322) green on all five jobs on the first attempt.
- **What changed:** `GET /candidates/search` (applicants of the caller's organization only; BM25 plus stored vectors fused by reciprocal rank fusion, then the recency rerank; one cached query embedding; lexical-only with a `degraded` flag if the provider is down; evidence of chunk ids and text spans; skill claims checked by the existing grounding; audited without the query text). The seeker feed and single-job match read stored vectors instead of embedding per job, flag keyword-only scores, and queue the missing embeddings.
- **Tests (CI run above):** backend unit `Test Files  50 passed (50)`, `Tests  407 passed (407)`; integration `Test Files  19 passed (19)`, `Tests  223 passed (223)`, which includes `retrieval.test.js` (12: a recruiter cannot find a candidate who applied elsewhere, even the strongest match; exactly one embedding call per search and none for stored documents, and a repeat is served from the cache; the degraded path returns lexical results with the flag and no error; evidence chunk ids resolve to stored chunks and spans point at query words; the seeker feed makes no embedding call and flags keyword-only jobs; a queued embed makes the next look semantic); Redis-down `Tests  6 passed (6)`.

**Group 3, measured retrieval quality.** Commits `8d65dee`, `8b976dd`, `eb67c87`; run [47369755333](https://github.com/aditsharma14/AI-Carrer/actions/runs/47369755333) green on all five jobs on the first attempt.
- **What changed:** a retrieval suite in `backend/eval` (keyword, tf-idf, BM25, embeddings, hybrid; nDCG@10, recall@5/10/20, MRR; the ten worst queries) and the stub run as part of `npm run eval:check`; `/metrics` gained `embedding_calls_total`, `embedding_texts_total`, `vector_search_duration_seconds`, `vector_search_truncated_total` and `retrieval_degraded_total`; `docs/RETRIEVAL_RESULTS.md` with tables generated by `eval/render-retrieval-report.js` from the committed result file; the manual eval workflow gained a `suites` input.
- **Tests (CI run above):** backend unit `Test Files  51 passed (51)`, `Tests  411 passed (411)` and the baseline check `No regressions.`; integration `Test Files  19 passed (19)`, `Tests  223 passed (223)`; frontend `Test Files  16 passed (16)`, `Tests  73 passed (73)`.
- **The stub gate is not a quality gate for semantics:** the stub embedder's vectors carry no meaning, so it protects the plumbing and the lexical methods; the check output says so.
- **Real-model result (one run, local Ollama `nomic-embed-text`, not the GitHub workflow):** on this synthetic data BM25 has the best nDCG@10 (0.902), hybrid 0.889, embeddings alone 0.810; hybrid does not clearly beat BM25. 28 queries, no significance test. See the document for what it cannot show.

- **Finding status:**
  - **RAG-01 closed** against its acceptance as written (persisted index, tenant-filtered search, attribution, retrieval evaluation in CI), on the evidence of `embeddings.test.js` and `retrieval.test.js` in runs [47366157176](https://github.com/aditsharma14/AI-Carrer/actions/runs/47366157176) and [47367893322](https://github.com/aditsharma14/AI-Carrer/actions/runs/47367893322) and the eval gate in run [47369755333](https://github.com/aditsharma14/AI-Carrer/actions/runs/47369755333). Limits: the career coach still embeds per call and does not use the stored vectors; the recruiter's queued batch matching still embeds the pool each run; the CI retrieval gate is stub-only.
  - **PERF-01 partly closed.** Closed: the seeker feed (no embedding call per job; `retrieval.test.js`, run [47367893322](https://github.com/aditsharma14/AI-Carrer/actions/runs/47367893322)). **Still open:** the analytics stampede (no single-flight lock on a stale cache).
  - **AI-05 stays open.** Done: a reproducible, committed retrieval comparison against baselines including the decoys. Not done: calibrating or rescaling the match score, printing raw per-candidate scores, and a scorer shown to beat tf-idf on the match suite; no Hugging Face model has been measured.
- **Known limitations:** vectors for a resume or job exist only after its embed job has run (until then keyword-only and flagged); a recruiter's search does not queue embeddings in candidates' tenants, it reports `unindexed`; the search pool is the newest 2,000 applications; the measurement is from one machine and one run each.
- **Next steps (not started):** run the retrieval suite on a Hugging Face model (needs `HF_TOKEN`, steps in `RETRIEVAL_RESULTS.md`); move batch matching and the coach to stored vectors; the analytics single-flight lock (PERF-01).

Phases 2 to 10 other than the parts of Phase 3 above have no tasks recorded yet; they are added when the preceding phase exits.

---

## Baseline (state before Phase 1 begins)

Recorded so progress can be measured against something real.

| Measure | Value | How measured |
| --- | --- | --- |
| Backend tests | 162 passing (unit; 0 real-database) | `npm test` |
| Frontend tests | 31 passing | `npm test` |
| AI quality gate (stub) | passing against the committed baseline | `npm run eval:check` |
| Production dependency vulnerabilities | 0 (backend), 0 (frontend) | `npm audit --omit=dev` |
| CI jobs on `main` | backend, frontend, docker, stack smoke test, CodeQL | GitHub Actions |
| Open P0 findings | 2 | this audit |
| Backend files directly referenced by a test | 40 of 151 | `audit-evidence/06-test-coverage-map.js` |
| Models / endpoints | 17 / 47 | route-table script 03 |
| Frontend API calls without a backend route | 3 (of 48) | script 04 |
| Frontend files (source) | 129 files; 124 reachable | script 05 |
| Governance documents | untracked (not yet committed) | `git status` at session start |

**Not measured, and not claimed:** real-database test count (0), line coverage (no tool installed), latency or throughput, real-model quality baselines. The CI result on `main` and the number of open pull requests were observed during the session and are not re-checked by any script here.

## Change log

| Date | Change |
| --- | --- |
| 2026-12-04 | Task "Production-shaped retrieval" landed on `main` in three groups, each CI-verified: persisted embeddings and vector store (`f502455` to `8b56649`, run [47366157176](https://github.com/aditsharma14/AI-Carrer/actions/runs/47366157176)), retrieval in the product (`0f50716`, `a5fa197`, run [47367893322](https://github.com/aditsharma14/AI-Carrer/actions/runs/47367893322)), measured retrieval quality (`8d65dee` to `eb67c87`, run [47369755333](https://github.com/aditsharma14/AI-Carrer/actions/runs/47369755333)). RAG-01 closed; PERF-01 partly closed (feed yes, analytics stampede open); AI-05 stays open. TD-11 partly paid down. Hugging Face retrieval run not done (needs `HF_TOKEN`) |
| 2026-12-04 | Task "Authorization, sessions and code health" landed on `main` in four groups, each CI-verified: authorization (`c2bbc64` to `a549884`, run [47321225869](https://github.com/aditsharma14/AI-Carrer/actions/runs/47321225869)), sessions (`879ccc3` to `e316a19`, run [47323274717](https://github.com/aditsharma14/AI-Carrer/actions/runs/47323274717)), limits and headers (`e5d0bbd` to `f7a4100`, run [47341461510](https://github.com/aditsharma14/AI-Carrer/actions/runs/47341461510)), code health (`8a9d139` to `f1986dc`, run [47342856388](https://github.com/aditsharma14/AI-Carrer/actions/runs/47342856388)). RBAC-01, AUTH-03, AUTH-04, SEC-02, SEC-04, SEC-05, SEC-06 and DEBT-01 closed; AUTH-02, AUD-01 and DOC-01 partly closed (see the sections above). TD-08, TD-09, TD-12, TD-24, TD-26, TD-33, TD-34 paid down; R-22 moved to Mitigating (not closed: the log has no read endpoint) |
| 2026-12-04 | `m1.3-fast-fixes` merged into `main` with a merge commit (`98c55bf`, after fast-forwarding local `main` to `origin/main` `583fc71`); PR #22 shows MERGED; CI run [47279969816](https://github.com/aditsharma14/AI-Carrer/actions/runs/47279969816) green. M1.0 and M1.1 marked COMPLETED; TEN-01, TEN-02, TEN-03 closed on the evidence of runs [46264011923](https://github.com/aditsharma14/AI-Carrer/actions/runs/46264011923) and [47279969816](https://github.com/aditsharma14/AI-Carrer/actions/runs/47279969816). M1.3 stays VERIFICATION REQUIRED, no finding closed. M1.2 authorized for the next session |
| 2026-12-04 | M1.2 landed on `main` (`8af9b50` to `cbcd1ea`); CI run [47285617547](https://github.com/aditsharma14/AI-Carrer/actions/runs/47285617547) green, including the journey test; API-01 and PROD-01 closed; M1.2 marked COMPLETED |
| 2026-12-04 | M1.6 landed on `main` (`3d50903`, `91a05c5`, `71aba3c`); CI run [47318888406](https://github.com/aditsharma14/AI-Carrer/actions/runs/47318888406) green; DATA-01 closed; TD-05 paid down; R-06 stays Open (deletion and export missing) |
| 2026-12-04 | M1.4b landed on `main` (`94f5b90`, `e0b1e7e`); CI run [47318059256](https://github.com/aditsharma14/AI-Carrer/actions/runs/47318059256) green; JOB-01 and DEBT-01 closed; TD-04 paid down; R-07 closed |
| 2026-12-04 | M1.4a landed on `main` (`032e527`, `3bde3eb`, `b9844b3`); CI run [47303801950](https://github.com/aditsharma14/AI-Carrer/actions/runs/47303801950) green; DATA-03 closed; TD-06, TD-29 paid down; R-08 closed |
| 2026-12-04 | M1.3 test gaps closed (Redis-down, validator and landing-page tests, `ead2382`, `f20e7fb`, `a0a9588`, `f253271`); CI run [47281981341](https://github.com/aditsharma14/AI-Carrer/actions/runs/47281981341) green on `main`; M1.3 marked COMPLETED; stale TEN-01/TEN-02 sentence under the milestone table corrected |
| 2026-11-29 | D2 and D3 decided (accept the recommendations); M1.3 authorized to run before M1.2; six findings added (53 total); M1.3 started on a local branch |
| 2026-11-29 | M1.1 authorized (local commits only) and implemented on `m1.1-tenant-safety-net`: plugin fixed for Mongoose 9, bulk/insertMany/aggregate guards, populate scoped, M1.0 test transition done, isolation matrix added. Unit suite 228 passing; integration tests not executed locally. TEN-01 and TEN-02 OPEN, VERIFICATION REQUIRED. M1.0 row corrected: PR #18 is open with CI green on `fb839b5` (it said "local, not pushed") |
| 2026-11-25 | Phase 0 approved with conditions by the user; D1 decided (CI replica-set service containers); `GAP_ANALYSIS.md` Phase 0 status corrected (TD-35, D6). Phase 1 not authorized; TEN-01 and TEN-02 open |
| 2026-11-25 | Phase 0 audit written; governance review corrected figures and wording (see `PHASE_0_APPROVAL_REVIEW.md`), added completion criteria, approval states, M1.4a/b split and Task 0.7 |
