# Progress master (combined run)

| task | status | commit | CI |
|---|---|---|---|
| 1 RAG eval suite | done (stub; dense/hybrid not evidence) | 51a1ec6 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48285602367 |
| 2 grounding | done (scripted judge; real-model slot not executed; 1 pinned injection gap) | 9a61bc3 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48286830791 |
| 3 agent eval harness | done (14 scripted tasks, 6 categories; docs/AGENT_EVAL.md; CI step in backend job) | 51d0c9f | https://github.com/aditsharma14/AI-Carrer/actions/runs/48287920730 |
| 4 reliability layer | done (CI run 48331390213 green): ledger in aiClient; semantic cache wired into coaching sendMessage (tenant+user scoped, first-turn only, metric ai_semantic_cache_total, hit test); SSE route POST /coaching/sessions/:id/messages/stream (reply delivered in word events; cancel stops remaining events and, if gone before the turn, makes no model call; a model call already in flight is NOT recallable); 3-provider chain test; validation+repair pre-existing | 615153c / 3887af9 / e5dbc7b | https://github.com/aditsharma14/AI-Carrer/actions/runs/48323411708 (green; the run on 3887af9 was red from a pre-existing flaky leak-check test, fixed forward in e5dbc7b) |
| 5 real-model slot | done as a slot: eval:real (skips cleanly, verified), pytest -m real (skips, verified), AI_LAB_RESULTS section 8 NOT EXECUTED (in render.py so regeneration keeps it); no real run | 615153c / 3887af9 / e5dbc7b | https://github.com/aditsharma14/AI-Carrer/actions/runs/48323411708 (green; the run on 3887af9 was red from a pre-existing flaky leak-check test, fixed forward in e5dbc7b) |
| 6 fairness and drift | done: gate pre-existed (test_fairness, runs in CI), drift.py + 4 tests added, R-37 residual recorded; no real model pair compared | 615153c / 3887af9 / e5dbc7b | https://github.com/aditsharma14/AI-Carrer/actions/runs/48323411708 (green; the run on 3887af9 was red from a pre-existing flaky leak-check test, fixed forward in e5dbc7b) |
| 7 mutation testing | done with limits: nightly + manual Linux run, per-file floors enforced (unit 81.63% overall; auth 97.83, rbac 96.40, rateLimit 79.07), real-DB job mutates the claim repositories (covered score 88.89/87.50, whole-file 27.59/25.45); 73+3 survivors left; docs/MUTATION_TESTING.md | pending | https://github.com/aditsharma14/AI-Carrer/actions/runs/48408915213 |
| 8 concurrency | done: integration/concurrency.test.js, 5 races x 50 in each of the 3 integration passes (CONCURRENCY_REPEAT=50): approval claim, job claim (incl. lapsed lease), same-email signup (no orphans), refresh race, double delete; one fix to the harness (per-IP limit) | 85d2f69, 096b4ad, 70b1edb | https://github.com/aditsharma14/AI-Carrer/actions/runs/48403593244 |
| 9 chaos | done: chaos.test.js (real misbehaving HTTP service: 5xx, malformed, contract-breaking, dropped, down, breaker open/recover, slow), chaosDelivery.test.js (worker crash+retry, duplicate delivery, duplicate approval), docs/CHAOS.md matrix; KNOWN GAP: a hung AI service is waited on ~135 s (it.todo); mongo txn abort not injected | 70b1edb | https://github.com/aditsharma14/AI-Carrer/actions/runs/48403593244 |
| C1 request deadline | done locally: AI_SERVICE_DEADLINE_MS (8000) caps every single-shot Node->Python call, X-Deadline-Ms header, Python stops starting provider attempts after it (ContextVar), chaos it.todo now passes; 3 Python tests | 0448c33 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48615821129 |
| C2 survivors + mongo abort | done: runToken 67.81 -> 98.63 mutation (floor 95); Mongo abort tests | see git log | https://github.com/aditsharma14/AI-Carrer/actions/runs/48619890696 |
| C3 citation grounding wired into coach | done (CI green) | af9f450 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48623204129 |
| 10 differential JS vs Python (500 generated inputs, 8 outputs) | done | d1383b9 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48627464626 |
| 11 property tests + fuzzing (found: deep-nesting 500) | done | dca1ece | https://github.com/aditsharma14/AI-Carrer/actions/runs/48632034203 |
| 12 query plans on real Mongo (11 queries) + audit index fix | partial: no migrations, benchmarks or load script (no DB or stable machine here) | 64c3fae | https://github.com/aditsharma14/AI-Carrer/actions/runs/48636272257 |
| 12b audit actor/action plans + index; migrations; benchmarks + CI gate; local load script | done (CI green) | dd330cf | https://github.com/aditsharma14/AI-Carrer/actions/runs/48640772298 |
| 13 idempotency keys, outbox, Redis single-flight (TD-50 closed) | done (first CI run caught IdempotencyKey missing from the account-data inventory; fixed forward in 24b074a; all 7 jobs green) | 40eaeb5 + 24b074a | https://github.com/aditsharma14/AI-Carrer/actions/runs/48645902049 |
| S1 noisy-neighbour quotas (org window quota + bulkhead on 11 AI routes) | done (org window quota + in-flight bulkhead on 11 AI routes; defaults are placeholders with no traffic data) | 4f525cd | https://github.com/aditsharma14/AI-Carrer/actions/runs/48648728701 |
| S2 capacity model (generated from config, drift-tested; latencies ASSUMED) | done (generated from config, drift-tested; latencies ASSUMED) | 36b535b | https://github.com/aditsharma14/AI-Carrer/actions/runs/48648728701 |
| S3 cost model (prompt sizes measured from real builders; outputs and prices ASSUMED/ILLUSTRATIVE) | done (input tokens measured from real prompt builders; outputs and prices ASSUMED/ILLUSTRATIVE) | f7b625f | https://github.com/aditsharma14/AI-Carrer/actions/runs/48651409164 |
| S4 API evolution policy, deprecation middleware + metric, API-surface gate (63 routes), feature flags (2 coach kill switches) | done (policy, deprecation headers + metric, 63-route surface gate, 2 coach kill switches; shapes not gated) | b5a8138 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48651409164 |
| S5 data lifecycle catalog (24 models, schema TTLs cross-checked, generated doc; 2 retention gaps flagged for owner) | done (24 models cross-checked against schema TTLs; 2 retention gaps flagged for owner) | 414f94c | https://github.com/aditsharma14/AI-Carrer/actions/runs/48654617749 |
| S6 resilience library (timeout, jittered retry, bulkhead, composed with the breaker); adopted in SMTP send | done (adopted in SMTP send only; AI chain and Node-to-Python client not migrated) | d57f283 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48654617749 |
| G1 | done (shared timeout/bulkhead/circuit-breaker primitives adopted in the local AI provider chain and Node-to-Python client) | 50364e0 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48842573442 |
| G2 | done: per-org queue fairness uses process-local state without an extra Redis round trip; integration tests use raised quota limits; CI green on all jobs and all 3 integration passes (33 files / 596 tests each) | ee03c77 + 82a7172 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48862573975 |
| G3 | done: critical API request schemas and standard error response shape gated by contract snapshots; CI green on all jobs and all 3 integration passes (33 files / 596 tests each) | 7999520 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48851879580 |
| X1 | done: moved all 11 service stubs and stub-only heuristics into the centralized provider; six CI pushes green, each with PASS-1/2/3 at 33 files / 596 tests | 5ea284c, 9e0c5d7, 69765b8, bac9f75, a7b213f, 381c429, 951f51d, a808149, 1b0073f, 630b289, 96ee49d | [48870672227](https://github.com/aditsharma14/AI-Carrer/actions/runs/48870672227), [48875014087](https://github.com/aditsharma14/AI-Carrer/actions/runs/48875014087), [48877120524](https://github.com/aditsharma14/AI-Carrer/actions/runs/48877120524), [48879736183](https://github.com/aditsharma14/AI-Carrer/actions/runs/48879736183), [48882346453](https://github.com/aditsharma14/AI-Carrer/actions/runs/48882346453), [48946788615](https://github.com/aditsharma14/AI-Carrer/actions/runs/48946788615) |
| X2 | done: removed runtime mock forwarding and replay/eval placeholders; added a source gate rejecting inline mock properties; backend suite 105 files / 1,078 tests, eval:agent 14/14, eval:check no regressions; CI green on all jobs and all 3 integration passes (33 files / 596 tests each) | d76dd2c | https://github.com/aditsharma14/AI-Carrer/actions/runs/48948959652 |
| S7 | done: root cause of the ~4.05 s Mongo-slow stall found (harness artifact: failpoint delays every find; a cold-cache request runs 4 sequential finds; reproduced locally; target 2500 ms unchanged). Harness fix d3c3b7c; two consecutive green game-day runs (Mongo-slow p95 1038 and 1043 ms, 0 429s, 49 outside-fault samples). Cold path (about 4 s) measured but ungated; reducing its round trips is an owner decision. SIMULATED | 6b03f77, d3c3b7c | [49090830984](https://github.com/aditsharma14/AI-Carrer/actions/runs/49090830984), [49091178096](https://github.com/aditsharma14/AI-Carrer/actions/runs/49091178096) (earlier red: 49088702787, 49089397190) |
| S8 | done: SIMULATED postmortem documents the initial threshold finding, 49002603679/49074494827's repeated Mongo stall, the harness rate-limit finding and its diagnosis, and the unresolved Mongo source; records measured recovery/jobs/fallback, distinguishes observed from planned sample changes, and preserves the red gate | [GAMEDAY_POSTMORTEM.md](GAMEDAY_POSTMORTEM.md) | - |
| S9 | done: four RFCs record the accepted per-key budget (96/88 planned), 40-read outside-fault sampling, recovery-window policy, unchanged Mongo p95 gate and unresolved cause, and simulated evidence contract | [RFC 001](rfcs/001-simulated-load-budget.md), [RFC 002](rfcs/002-fault-recovery-measurement.md), [RFC 003](rfcs/003-mongo-slow-p95-investigation.md), [RFC 004](rfcs/004-simulated-game-day-evidence.md) | - |
| S10 | done: CI debt-ratchet step ran and passed on 06625bb (40 active entries, no new IDs); CI 49088324963 green on all 8 jobs, PASS-1/2/3 each 33 files / 596 tests | 06625bb | [49088324963](https://github.com/aditsharma14/AI-Carrer/actions/runs/49088324963) |
| 14 | done: tenant + requestId on every log line, email/PII masking in logs, 8 alert rules as code (ops/alerts, generated YAML drift-tested), docs/SLOS.md (5 proposed SLOs, targets not measured), runbook section per alert with a link test and a test that every alert metric is exported | 4fd20e8 | [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138) |
| R1 | done: config/envSchema.js declares all env vars (a test scans src/ for undeclared ones), types/ranges/enums everywhere, production-required vars, placeholder and short-secret rejection, boot-refusal test; MONGODB_URI shape enforced in production only (scripts use placeholders) | ecdfb87, 1caecb0 | [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138) |
| R2 | done: real-process tests (CI, Linux): SIGTERM mid-request (/ready 503, in-flight and in-drain requests finish, exit 0), SIGTERM mid-job (finishes once, not rerun), SIGKILL mid-job (requeued, completion recorded once, started twice = at-least-once); AI service SIGTERM mid-request finished 200 in 3960 ms, exit 0 (SIMULATED, CI runner). Not run locally (no Redis, Windows) | df425dd, 1caecb0 | [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138) |
| R3 | BLOCKED (reverted e9f9f11): queue check + AI service as degraded was built with a test per dependency, but it broke test/integration/harness.test.js in two passes (the first red hid the second: with the AI service configured /ready lists an extra ai-service check). Fix is known (that test must expect queue, and ai-service per pass with degraded when down) and was not pushed because the rule allows one fix-forward. needs-owner: re-attempt R3? | 0bfcc11 (reverted) | [49224222659](https://github.com/aditsharma14/AI-Carrer/actions/runs/49224222659) red; revert green [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138) |; R3 re-attempt decision (reverted after two reds); backup schedule and real RPO/RTO (R4); AI service/alert thresholds need real traffic
| R4 | done: scripts/backup.js, restore.js (empty target only, checksum + count + index verification), restore-smoke.js (29 checks through app repositories incl. schema index diff), CI step; CI restored 25 collections / 16 synthetic documents, integrity ok, 29 smoke checks passed (SIMULATED, CI runner); RPO/RTO are targets, not measured; docs/BACKUP_RESTORE.md | fcb218c | [49226185138](https://github.com/aditsharma14/AI-Carrer/actions/runs/49226185138) |
| R5 | todo | - | - |
| R6 | todo | - | - |
| R7 | todo | - | - |
| R8 | todo | - | - |
| 15 | todo | - | - |
| 16 | todo | - | - |
| 17 | todo | - | - |
| 18 | todo | - | - |
| 19 | todo | - | - |
| 20 | todo | - | - |
| 21 | todo | - | - |
| 22 | todo | - | - |
| 23 | todo | - | - |
| T1 | dropped: not SDE-3 scope | - | - |
| T2 | dropped: not SDE-3 scope | - | - |
| T3 | dropped: not SDE-3 scope | - | - |
| T4 | todo | - | - |
| D1 | todo | - | - |
| D2 | todo | - | - |
| D3 | todo | - | - |
| D4 | todo | - | - |
| D5 | todo | - | - |
| D6 | todo | - | - |
| E1 | todo | - | - |
| E2 | todo | - | - |
| E3 | todo | - | - |

needs-owner: real-model keys (Groq/HF) for any real-model number; retention limits for AuditLog and Notification (docs/DATA_LIFECYCLE.md); real traffic to replace the placeholder org quota defaults (60/min, 8 in flight); global fairness across API instances.

next: checkpoint R4 reached. After 'continue': R5 (R3 is blocked, needs-owner).

## Task definitions

Order: 14, R1, R2, R3, R4 | R5, R6, R7, R8 | 15, 16, 17, 18, 19 | 20, 21, 22, 23 | D1, D2, D3 | D4, D5, D6 | T4, E1, E2, E3. Checkpoints (stop and report): R4, R8, 19, 23, D3, D6, E3.

14 Observability: structured logs (requestId, tenant, no PII), Prometheus metrics (HTTP, queue depth, AI calls with latency, tokens, cost, fallback rate, agent steps), docs/SLOS.md with 3-4 SLOs, alert rules as code, a runbook per alert with a test that each alert links to an existing runbook.
R1 Fail-fast config: validate every env var at startup with a schema (required in production, no defaults for secrets, reject placeholders such as "changeme"); tests per rule; the process refuses to boot with a clear message.
R2 Graceful lifecycle: SIGTERM drains HTTP, stops taking queue jobs, finishes or re-queues in-flight work, closes Mongo and Redis; a test that kills the process mid-request and mid-job and asserts no lost or duplicated work; same for the AI service.
R3 Health: separate liveness and readiness (Mongo, Redis, queue required; AI service as degraded not down); a test per dependency down.
R4 Backup and restore: dump and restore scripts, a CI job that restores into an empty real DB and runs integrity and smoke queries, docs/BACKUP_RESTORE.md with RPO and RTO as targets, not measured.
R5 Security hardening: security headers, CORS, cookie flags tests; request size and timeout limits; SSRF guard on outbound fetches; lockfile pinning checks; SBOM in CI; non-root, read-only-filesystem container checks in CI.
R6 Release and rollback: a tagged release workflow running the full suite, building images, running the docker smoke test, generating a changelog from commits, with a documented one-command rollback and a CI test that a down migration restores the previous state on seed data.
R7 Audit and cost visibility: every mutating route writes an audit event (route-coverage test); per-tenant usage and cost counters exposed as metrics; optional Sentry-compatible error hook, off by default.
R8 Staging-in-CI: boot the full stack from release images, seed, run E2E and a 60-second load test, assert SLO targets, record numbers in docs/PERFORMANCE.md labelled "CI runner, not production".
15 OpenAPI generated from route validation schemas, served at /api/v1/openapi.json; CI fails on an undocumented route or a frontend call to one.
16 Type checking of JavaScript via tsc --checkJs strict (no TypeScript source files) on tenant plugin, ai/runtime, ai/client, identity, repositories; CI gate; record % files covered; types from ai/contracts via JSDoc.
17 Frontend: error and offline states on every fetching screen, axe in CI (zero serious), bundle budget, coverage floors raised by at least 10 points with component tests on the weakest screens.
18 Security model: STRIDE per component mapped to tests; gitleaks, npm audit and pip-audit gates; a regression test per closed finding.
19 DX and docs-as-tests: one-command dev stack with seed data; npm run verify with a clear message per stage; README quick start executed in CI from a clean checkout; env vars in code and .env.example must match (test fails on drift).
20 Code health: knip (dead code), jscpd (duplication), complexity cap, madge (cycles) in CI; fix findings, never raise caps; one typed error taxonomy (code, httpStatus, retryable, userMessage) used by every route, with a test that no route returns a raw stack, plus a frontend mapping test.
21 docs/FAILURE_MODES.md as a dependency x failure matrix; every cell has a test or an explicit "known gap" linked to the debt register.
22 CSV and REST connector adapters with schema mapping, validation report and dry-run on synthetic fixtures, with tests.
23 Architecture fitness checks in CI (no cross-boundary imports, orgId-first repository signatures, no DB driver in the AI image, every AI capability has a JS fallback and a parity test); flake detector; per-suite time budgets; a route-coverage matrix test (every route has auth, RBAC and tenant tests).
D1 Consistency model: write docs/CONSISTENCY.md and tests for every multi-step write (apply, approval, delete/export): what is atomic, what is eventually consistent, and the ordering and duplicate-delivery guarantees, each backed by a test. Add a model-based test (random operation sequences against a reference model) for the job and application state machine, fixed seed in CI.
D2 Backpressure and queue correctness: poison-message quarantine with a dead-letter queue and a replay command, retry budgets per job type, and a test that a poisoned job doesn't block the queue. Measure the quiet-tenant latency under flood and gate it.
D3 Cache correctness: stampede protection, negative caching, a TTL and invalidation matrix, and a test that a stale read can never cross tenants.
D4 Agent runtime hardening: step and tool budgets enforced, a prompt-injection test corpus run against the guardrails (pass-rate gate, pinned gaps listed with debt ids), and a deterministic replay test from a recorded trace.
D5 Performance engineering: profile the top 3 hot paths (include the cold-cache 4-find path if profiling agrees), commit before/after benchmarks with the gate, and write one short docs/PERF_CASE_STUDY.md with the measured change and what didn't help.
D6 Public API quality: consistent pagination, error shapes, rate-limit headers, and an idempotency contract in OpenAPI. Add contract tests generated from the spec, and a breaking-change detector in CI that diffs the spec against the v1 snapshot.
T4 Mutation: raise the claims-path (real-DB) job score above 75% whole-file, or document per function why the rest can't be killed. Ratchet every per-file floor to achieved minus 3.
E1 Real-model slot: make the real-model eval and pytest -m real runs reproducible with one command, with results written to docs/REAL_MODEL_RESULTS.md. Do NOT run them without keys; build the slot and mark it needs-owner.
E2 Architecture decision log: back-fill ADRs for the 10 biggest decisions, each linking the commit, test and CI run that enforce it.
E3 docs/EVIDENCE.md: claim, number, script, CI run, NOT measured. Every README claim must link to a row, and a CI test fails on a README number that isn't in the table.

Run rules (summary): commit as aditsharma14, no trailers or AI mentions; push only when the previous push is green on all jobs and PASS-1/2/3 (33 files / 596 tests each, never fewer); red CI: fix forward once, else revert and mark blocked; never weaken a gate; label CI-runner results SIMULATED; at most 4 lines of notes per task; a task over about 20 tool calls becomes partial. Known local-only flakes: ragEval timeout (TD-51), debtRatchet.test.js on Windows.
