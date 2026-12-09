# Progress master (combined run)

| task | status | commit | CI |
|---|---|---|---|
| 1 RAG eval suite | done (stub; dense/hybrid not evidence) | 51a1ec6 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48285602367 |
| 2 grounding | done (scripted judge; real-model slot not executed; 1 pinned injection gap) | 9a61bc3 | https://github.com/aditsharma14/AI-Carrer/actions/runs/48286830791 |
| 3 agent eval harness | done (14 scripted tasks, 6 categories; docs/AGENT_EVAL.md; CI step in backend job) | 51d0c9f | https://github.com/aditsharma14/AI-Carrer/actions/runs/48287920730 |
| 4 reliability layer | partial: ledger (wired into aiClient), semantic cache, SSE helper with cancel-stops-spend test done; MISSING: semantic cache and SSE not wired to a route/provider (providers are non-streaming); 3-provider chain Groq>Ollama>HF only tested for 2 providers (existing aiFallback tests); validation+repair retry pre-existing | 615153c / 3887af9 / e5dbc7b | https://github.com/aditsharma14/AI-Carrer/actions/runs/48323411708 (green; the run on 3887af9 was red from a pre-existing flaky leak-check test, fixed forward in e5dbc7b) |
| 5 real-model slot | done as a slot: eval:real (skips cleanly, verified), pytest -m real (skips, verified), AI_LAB_RESULTS section 8 NOT EXECUTED (in render.py so regeneration keeps it); no real run | 615153c / 3887af9 / e5dbc7b | https://github.com/aditsharma14/AI-Carrer/actions/runs/48323411708 (green; the run on 3887af9 was red from a pre-existing flaky leak-check test, fixed forward in e5dbc7b) |
| 6 fairness and drift | done: gate pre-existed (test_fairness, runs in CI), drift.py + 4 tests added, R-37 residual recorded; no real model pair compared | 615153c / 3887af9 / e5dbc7b | https://github.com/aditsharma14/AI-Carrer/actions/runs/48323411708 (green; the run on 3887af9 was red from a pre-existing flaky leak-check test, fixed forward in e5dbc7b) |
| 7-23 | todo (not started; run stopped for scale) | - | - |

needs-owner: real-model keys (Groq/HF) for any real-model number.

next: task 7 (run limited to 4-6 by the owner)
