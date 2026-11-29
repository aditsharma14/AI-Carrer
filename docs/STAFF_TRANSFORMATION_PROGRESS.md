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
| Authorization to start Phase 1 | **GRANTED FOR M1.0 and M1.1** (done) **AND M1.3** (2026-11-29: implement locally on branch `m1.3-fast-fixes`; push and PR to be authorized after PR 20 merges); M1.2, M1.4a, M1.4b, M1.5, M1.6 NOT AUTHORIZED | A separate explicit authorization per milestone |
| Phase 1 completion | **IN PROGRESS** (M1.0 and M1.1 implemented, both VERIFICATION REQUIRED) | Every Phase 1 exit criterion met, with CI evidence |
| Production readiness | **NOT ASSESSED** | Phase 10; this programme does not claim it |

## Phase overview

| Phase | Status | Gate |
| --- | --- | --- |
| 0 Staff engineering audit | **COMPLETED**; approved with conditions (see approval states) | n/a |
| 1 Backend correctness and architecture | IN PROGRESS | Phase 0 approved with conditions; authorized one milestone at a time |
| 2 AI infrastructure | NOT STARTED | Blocked by Phase 1 exit (no open P0) |
| 3 Persistent RAG | NOT STARTED | Blocked by Phase 1, 2 |
| 4 Agent architecture | NOT STARTED | Blocked by Phase 2, 3 |
| 5 Product completeness | NOT STARTED | Blocked by Phase 1, 3 |
| 6 Distributed systems | NOT STARTED | Blocked by Phase 1 |
| 7 Security | NOT STARTED | Blocked by Phase 1, 5 |
| 8 Performance and observability | NOT STARTED | Blocked by Phase 1, 6 |
| 9 Testing | NOT STARTED | Begins inside Phase 1 (M1.0) |
| 10 Production readiness | NOT STARTED | Blocked by all |

**Open P0 findings:** TEN-01, TEN-02. Per the gating rule, no phase after Phase 1 may start until both are verified closed by CI against a real MongoDB.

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
- **Results:** 46 findings (2 P0, 13 P1, 24 P2, 7 P3); 36 technical-debt entries; 28 risks (22 original; R-23 to R-28 added in the governance review). **Update 2026-11-29:** TEN-03 added after approval, so the audit now has 47 findings (2 P0, 14 P1, 24 P2, 7 P3); debt and risk counts are unchanged. **Update 2026-11-29 (later):** six more verified findings were added from an external review (API-04, SEC-07, PROD-04, API-05, API-06, DEP-02), so the audit now has 53 findings (2 P0, 14 P1, 27 P2, 10 P3)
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
| M1.0 Integration harness | **VERIFICATION REQUIRED** | Branch `m1.0-integration-harness`, pushed; PR #18 **open, not merged**. CI run [45559697420](https://github.com/aditsharma14/AI-Carrer/actions/runs/45559697420) on `fb839b5` passed all five jobs, including `integration` against a real MongoDB replica set (first real-database execution of the suite). Complete once merged and green on `main`. See [`INTEGRATION_TESTING.md`](INTEGRATION_TESTING.md) |
| M1.1 Tenant safety net (TEN-01, TEN-02) | **VERIFICATION REQUIRED** | Implemented on branch `m1.1-tenant-safety-net` (branched from `m1.0-integration-harness` because PR #18 is not merged; local commits, not pushed). Unit suite executed and passing; the integration tests are **written but not executed** (no MongoDB here). TEN-01 and TEN-02 remain **OPEN** until the closure rule is met. Details below |
| M1.2 UI/API contract (API-01, PROD-01) | NOT STARTED | Needs decision 2 |
| M1.3 Fast security and resilience fixes (SEC-01, SEC-03, OPS-01, plus API-04, SEC-07, API-05, API-06, PROD-04) | **IN PROGRESS** | Authorized 2026-11-29 to run before M1.2. Branch `m1.3-fast-fixes`, local only |
| M1.4a Atomic multi-write operations (DATA-03) | NOT STARTED | Needs M1.1 and a replica set from M1.0 |
| M1.4b Job lifecycle (JOB-01) | NOT STARTED | Needs M1.4a |
| M1.5 Sessions (SEC-02) | NOT STARTED | |
| M1.6 File handling (DATA-01) | NOT STARTED | Needs M1.4b and decision 3 |

**Phase 1 is complete only when every exit criterion in the roadmap is met with CI evidence.** TEN-01 and TEN-02 remain open until the integration job is green on `main`; they are not closed by a merge alone.

### Milestone M1.1: Tenant safety net (TEN-01, TEN-02)
- **Type:** B (implementation)
- **Status:** VERIFICATION REQUIRED. **TEN-01: OPEN, VERIFICATION REQUIRED. TEN-02: OPEN, VERIFICATION REQUIRED.**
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
- **Closure (unchanged rule):** TEN-01 and TEN-02 close only when this branch is merged to `main` and the CI `integration` job is green on `main` with `tenant.test.js`, `tenantPlugin.test.js` and `isolation.test.js` running as ordinary tests. Record the CI run link here when that happens.
- **First CI run (PR #19) found a second defect that TEN-01 had masked:** `tenant.middleware.js` used `String(membership.orgId)`, but `findActiveByUserId` populates `orgId`, so the tenant id was the printed Organization document, not an id. Every tenant-scoped request then failed with a CastError (400), and `X-Org-Id` matching never succeeded. Fixed in the middleware (`membership.orgId?._id ?? membership.orgId`) with `test/tenantMiddleware.test.js` (2 of its 4 tests fail against the old code; unit suite now 28 files, 232 tests). This is a real application defect, found only because a real database exposed it; it is now recorded in the audit as **TEN-03** (P1, added 2026-11-29).
- **Next steps:** your authorization to push `m1.1-tenant-safety-net` and open a PR against `main` (it will include M1.0's commits while PR #18 is unmerged; merging PR #18 first keeps the M1.1 diff small)

Phases 2 to 10 have no tasks recorded yet; they are added when the preceding phase exits.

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
| 2026-11-29 | D2 and D3 decided (accept the recommendations); M1.3 authorized to run before M1.2; six findings added (53 total); M1.3 started on a local branch |
| 2026-11-29 | M1.1 authorized (local commits only) and implemented on `m1.1-tenant-safety-net`: plugin fixed for Mongoose 9, bulk/insertMany/aggregate guards, populate scoped, M1.0 test transition done, isolation matrix added. Unit suite 228 passing; integration tests not executed locally. TEN-01 and TEN-02 OPEN, VERIFICATION REQUIRED. M1.0 row corrected: PR #18 is open with CI green on `fb839b5` (it said "local, not pushed") |
| 2026-11-25 | Phase 0 approved with conditions by the user; D1 decided (CI replica-set service containers); `GAP_ANALYSIS.md` Phase 0 status corrected (TD-35, D6). Phase 1 not authorized; TEN-01 and TEN-02 open |
| 2026-11-25 | Phase 0 audit written; governance review corrected figures and wording (see `PHASE_0_APPROVAL_REVIEW.md`), added completion criteria, approval states, M1.4a/b split and Task 0.7 |
