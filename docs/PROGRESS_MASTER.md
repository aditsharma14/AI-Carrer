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
| S7 | in progress: the 49008993420 timeline showed 8 HTTP 429s on GET /api/v1/resumes at 54.568–59.495 s, all 9.895–14.822 s after the last fault ended and inside the 30 s recovery window; root cause was ~136 general-tier requests/key/min from the harness. Fix paces reads at ≥1 s, polls jobs at ≥2 s, separates load/jobs across two synthetic users, records 429s, and fails on any 429 outside fault/recovery windows; two green manual runs pending | 5d7285f, 672f4bb, f6f0740, f81cc9c + rate-budget fix pending | https://github.com/aditsharma14/AI-Carrer/actions/runs/49001117940, https://github.com/aditsharma14/AI-Carrer/actions/runs/49002603679, https://github.com/aditsharma14/AI-Carrer/actions/runs/49006740662, https://github.com/aditsharma14/AI-Carrer/actions/runs/49008993420 |
| S8 | todo: write SIMULATED postmortem from the S7 run findings | - | - |
| S9 | todo | - | - |
| S10 | todo | - | - |
| 14 | todo | - | - |
| R1 | todo | - | - |
| R2 | todo | - | - |
| R3 | todo | - | - |
| R4 | todo | - | - |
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

next: S7-S10; checkpoint reached after X2.
