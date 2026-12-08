# ai_service

One Python package, two entry points (docs/adr/0013):

- `ai_service.service`: the stateless **Flask service** the Node API calls for AI capabilities. No database, no tenant
  knowledge; Node filters by tenant before it calls.
- `ai_service.lab`: the **evaluation lab** (statistics, calibration, fairness; notebooks in `notebooks/`) that measures
  the same code the service runs.

## The service

```
cd ai_service
python -m pip install -r requirements-lab.txt                  # runtime + dev pins, installs ai_service editable
AI_SERVICE_SECRET=dev-secret python -m flask --app "ai_service.service.app:create_wsgi_app()" run -p 5001
python -m pytest && python -m ruff check . && python -m mypy   # tests, lint, strict types on the service
docker build -t ai-service ai_service                          # multi-stage, non-root, gunicorn
```

| | |
|---|---|
| `GET /health`, `GET /ready` | open (no secret). `/ready` is 503 until `AI_SERVICE_SECRET` is set. |
| `POST /v1/match/skills` | the pilot capability: the skills diff, ported from `diffSkills` in the Node API. |
| auth | `X-Service-Auth: v1.<unix s>.<hex HMAC-SHA256(secret, "<ts>.<METHOD>.<path>.<sha256(body)>")>`, constant-time compare, 60 s skew |
| limits | body over `AI_SERVICE_MAX_BODY_BYTES` (5 MB): 413. At most 200 skills of 100 characters. Unknown fields: 422. |
| logs | JSON lines: request id, route, status, duration. **Never request or response text**, validation errors carry the field path and error type only. |
| request id | `X-Request-Id` from Node is propagated (validated), or generated. |

### Contracts

`contracts/*.schema.json` (JSON Schema) plus `contracts/examples/*.json` (cases both sides must agree on) are the single
source of truth. Python validates against them (`tests/service/test_contracts.py`); Node validates every request and
response against a mirror in `backend/src/ai/contracts` (`node scripts/sync-contracts.js` refreshes it, and
`backend/test/aiServiceContract.test.js` fails if the mirror drifts or if the JavaScript implementation disagrees with an example).

### Forbidden packages

`python tools/check_forbidden.py ..` fails if `openai` or `anthropic` (or `@openai/*`, `@anthropic-ai/*`) appears in any
requirements file, `pyproject.toml`, `package.json` or import, anywhere in the repo. Providers are called over plain HTTP or
through `groq`, `huggingface_hub`, `ollama`.

---

# ai_service

The evaluation lab for AI-Carrer. **Python produces analyses and artifacts; the Node application consumes them** and stays
the system of record. Nothing here is needed at runtime: the one artifact the app reads is a small JSON file
(`backend/src/ai/calibration/match-calibration.json`), and the app falls back to the raw score if it is missing.

Rules of the lab:

- **Synthetic data only** (`backend/eval/data` and data generated from it). No real personal data, ever.
- **Every number in a report comes from a script or an executed notebook** in this repo. `docs/AI_LAB_RESULTS.md` is generated, not typed.
- **No JavaScript in the loop.** The notebooks run on the `ai_service` package alone: the scoring (`ai_service.lab.scoring`), the masking, the prompt
  A/B harness and the agent loop are all Python. That the Python scoring gives the JavaScript's scores is proven by goldens recorded from the JavaScript
  (`tests/goldens/pair_scores.golden.json`, `ab_v1.golden.json`, `traces_js.golden.json`) and by notebook self-checks that stop the run if they fail.
  A test fails if a notebook or a lab module starts a subprocess.
- Dependencies are pinned in `requirements.txt`. Python 3.11 or newer (developed on 3.13). Node 22 is needed only by the parity tests that compare with the JavaScript.

## Layout

| path | what |
|---|---|
| `src/ai_service/lab/` | importable package: `data` (loading), `metrics` (Brier, ECE), `stats` (bootstrap, permutation tests), `calibration`, `scoring` (the scoring, in Python), `fairness`, `ab` (prompt A/B), `traces` (agent-loop traces), `embedding_models`, `report`/`render` (generated report) |
| `notebooks/` | `01_retrieval_statistics`, `02_score_calibration`, `03_fairness_proxies`, `04_prompt_ab`, `05_agent_traces`, `06_embedding_models`, `07_fairness_masking` |
| `tests/` | pytest with known-answer cases |
| `data/` | saved pair scores from a real embedding model, so a notebook can rerun without calling one |

## Setup

Windows PowerShell:

```powershell
cd ai_service
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-lab.txt     # also installs ai_service itself (editable)
cd ..\backend; npm ci; cd ..\ai_service      # only the parity tests against the JavaScript need the backend's node_modules
```

Linux / macOS:

```bash
cd ai_service
python3 -m venv .venv && source .venv/bin/activate
python -m pip install -r requirements-lab.txt
(cd ../backend && npm ci)
```

## Everyday commands

```bash
python -m ruff check . && python -m ruff format --check .     # lint
python -m pytest                                              # unit tests (the calibration parity test needs node; it skips without it)
```

Run the notebooks headless, the way CI does (small settings, stub embeddings, nothing in the repo is overwritten):

```bash
mkdir -p out/executed
export AI_LAB_FAST=1 AI_LAB_EXPORT=out/match-calibration.json
for nb in notebooks/*.ipynb; do python -m jupyter nbconvert --to notebook --execute --output-dir out/executed "$nb"; done
python -m ai_service.lab.render --out out/AI_LAB_RESULTS.md
```

PowerShell sets variables with `$env:AI_LAB_FAST = "1"` before the command instead.

## Reproducing the committed results (real embeddings)

The committed calibration and report use two saved inputs made with a real embedding model: the Ollama `nomic-embed-text` scores in `data/` (made by the
JavaScript scoring, before the lab was moved to Python) and the committed retrieval measurements in `docs/measurements/`. Everything computed from them
(statistics, masking, calibration, comparisons) is recomputed by the notebooks.

```bash
# the full settings (no AI_LAB_FAST), against the saved real-embedding scores; notebook 02 writes backend/src/ai/calibration/match-calibration.json
for nb in 01_retrieval_statistics 02_score_calibration 03_fairness_proxies 04_prompt_ab 05_agent_traces 06_embedding_models 07_fairness_masking; do
  AI_LAB_SCORES=data/pair-scores.ollama.json \
  AI_LAB_FAIRNESS_SCORES=data/fairness-scores.ollama.json AI_LAB_FAIRNESS_SCORES_MASKED=data/fairness-scores.ollama.masked.json \
  python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/$nb.ipynb
done
python -m ai_service.lab.render        # regenerates docs/AI_LAB_RESULTS.md and its figures
```

Notebook 01 analyses the newest committed retrieval measurement that used a real embedding model (`docs/measurements/retrieval-*.json`). Notebook 06 compares the
committed ONNX and Ollama measurements. To run a real embedding model live in Python instead, install the optional ONNX requirements
(`requirements-onnx.txt`) and set `AI_LAB_EMBEDDER=onnx` for notebook 07 (it downloads `all-MiniLM-L6-v2` once); the result file records which embedder ran.

## Fairness, prompt A/B and agent traces

Notebook 03 analyses counterfactual scores (saved real-embedding files, or scored live on the stub in Python). Notebook 07 does the whole run in Python and checks
itself against the published before/after table (`data/fairness-reference.json`): it fails if a row moves by more than the tolerance stated in that file.

### Prompt A/B with a real model (manual)

Offline the model is a keyword heuristic behind a mock HTTP transport (`ai_service.lab.offline_model`) that ignores the prompt, so both arms are identical by construction.
To compare `resumeParser.v1` and `v2` on a real model (Groq shown; Hugging Face or a local Ollama model work the same way, see `backend/.env.example`):

```bash
AI_PROVIDER=groq GROQ_API_KEY=<your key> python -m ai_service.lab.ab --chain groq --out data/ab.groq.json
AI_LAB_AB_FILE=data/ab.groq.json python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/04_prompt_ab.ipynb
python -m ai_service.lab.render
```

A local model on CPU is slow (a few seconds per resume per arm; 73 resumes, two arms). Repeat runs before acting on a difference: sampling noise is not separated from the prompt effect.

### Agent traces

Notebook 05 drives the Python agent loop (`ai_service.capabilities.agent.loop`) with a scripted model through a seeded scenario mix (synthetic traces, not model
measurements) and checks its 400 runs against the same seed run through the JavaScript runtime. Real AgentRun documents exported from a test or staging database
(`backend/scripts/export-agent-runs.js --source mongo`, which stays for that purpose) can be analysed with `AI_LAB_TRACES_FILE=<file>`.

## Environment variables

| variable | effect |
|---|---|
| `AI_LAB_FAST` | small bootstrap sizes, for CI |
| `AI_LAB_SCORES` | path (relative to `ai_service/`) of a saved score file; without it, notebook 02 scores live on the stub, in Python |
| `AI_LAB_FAIRNESS_SCORES` / `AI_LAB_FAIRNESS_SCORES_MASKED` | saved counterfactual scores for notebook 03, masking OFF and ON (otherwise both are scored live on the stub) |
| `MASK_PROTECTED_ATTRIBUTES` | `false`, `0`, `off` or `no` turns the pre-scoring mask of name, contact details and graduation year off (on by default; read by both the Node API and this service) |
| `AI_LAB_AB_FILE` | the output of `python -m ai_service.lab.ab` for notebook 04 (otherwise the offline model runs) |
| `AI_LAB_EMBEDDER` | `stub` (default) or `onnx`: the embedder notebook 07 runs live |
| `AI_LAB_TRACES_FILE` | an exported AgentRun file for notebook 05 (otherwise generated by the Python loop) |
| `AI_LAB_EXPORT` | where notebook 02 writes the calibration JSON (default: the backend path the app reads) |
