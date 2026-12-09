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
| 8 concurrency | CI pending: integration/concurrency.test.js (approval claim, job claim, same-email signup, refresh race, double delete), CONCURRENCY_REPEAT=50; first CI run passed signup/claim/refresh 50x and failed delete reps only on the per-IP rate limit (harness), fixed in setup.js | pending | pending |
| 9 chaos | tests written (chaos.test.js, chaosDelivery.test.js, docs/CHAOS.md); known gap: hung AI service waits 135 s; mongo txn abort not injected | pending | pending |
| 10-23 | todo (not started; run stopped for scale) | - | - |

needs-owner: real-model keys (Groq/HF) for any real-model number.

next: task 8 (task 7 survivors: add auth/runToken/rbac unit tests, re-run mutation.yml, raise break)
