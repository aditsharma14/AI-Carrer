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
- **The real scoring code is measured, not re-implemented**: `backend/scripts/score-cli.js` is a Node CLI that prints the production match
  scores for (resume, job) pairs read as JSON lines, and `ai_service.lab.bridge` calls it.
- Dependencies are pinned in `requirements.txt`. Python 3.11 or newer (developed on 3.13). Node 22 is needed for the scoring bridge.

## Layout

| path | what |
|---|---|
| `src/ai_service/lab/` | importable package: `data` (loading), `metrics` (Brier, ECE), `stats` (bootstrap, permutation tests), `calibration`, `bridge` (scoring CLI), `report`/`render` (generated report) |
| `notebooks/` | `01_retrieval_statistics`, `02_score_calibration`, `03_fairness_proxies`, `04_prompt_ab`, `05_agent_traces` |
| `tests/` | pytest with known-answer cases |
| `data/` | saved pair scores from a real embedding model, so a notebook can rerun without calling one |

## Setup

Windows PowerShell:

```powershell
cd ai_service
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-lab.txt     # also installs ai_service itself (editable)
cd ..\backend; npm ci; cd ..\ai-lab           # the scoring bridge needs the backend's node_modules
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
python -m pytest                                              # unit tests (needs node for the parity test)
```

Run the notebooks headless, the way CI does (small settings, stub embeddings, nothing in the repo is overwritten):

```bash
mkdir -p out/executed
AI_LAB_FAST=1 AI_LAB_EXPORT=out/match-calibration.json \
  python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/01_retrieval_statistics.ipynb
AI_LAB_FAST=1 AI_LAB_EXPORT=out/match-calibration.json \
  python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/02_score_calibration.ipynb
```

PowerShell sets variables with `$env:AI_LAB_FAST = "1"` before the command instead.

## Reproducing the committed results (real embeddings)

The committed calibration and report were produced with a local Ollama embedding model (`ollama pull nomic-embed-text`):

```bash
# 1. score every labeled pair with the production code and save the scores (about a minute)
python -m ai_service.lab.bridge --provider ollama --model nomic-embed-text --out data/pair-scores.ollama.json
# 2. execute the notebooks against them; notebook 02 writes backend/src/ai/calibration/match-calibration.json
AI_LAB_SCORES=data/pair-scores.ollama.json python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/01_retrieval_statistics.ipynb
AI_LAB_SCORES=data/pair-scores.ollama.json python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/02_score_calibration.ipynb
# 3. regenerate the report from the results the notebooks saved
python -m ai_service.lab.render
```

Notebook 01 analyses the newest committed retrieval measurement that used a real embedding model (`docs/measurements/retrieval-*.json`).

## Fairness, prompt A/B and agent traces

```bash
# 03: counterfactual copies of every synthetic resume, scored by the production code twice: masking OFF (before) and ON (after, R-33)
python -m ai_service.lab.fairness --provider ollama --model nomic-embed-text --mask off --out data/fairness-scores.ollama.json
python -m ai_service.lab.fairness --provider ollama --model nomic-embed-text --mask on --out data/fairness-scores.ollama.masked.json
AI_LAB_FAIRNESS_SCORES=data/fairness-scores.ollama.json AI_LAB_FAIRNESS_SCORES_MASKED=data/fairness-scores.ollama.masked.json python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/03_fairness_proxies.ipynb
```

### Prompt A/B with a real model (manual)

On the stub both arms are identical by construction (its output ignores the prompt). To compare `resumeParser.v1` and `v2` on a real model,
from `backend/` (Groq shown; Hugging Face or a local Ollama model work the same way, see `backend/.env.example`):

```bash
AI_PROVIDER=groq GROQ_API_KEY=<your key> node scripts/prompt-ab.js --out ../ai_service/data/ab.groq.json
cd ../ai_service && AI_LAB_AB_FILE=data/ab.groq.json python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/04_prompt_ab.ipynb
python -m ai_service.lab.render
```

A local model on CPU is slow (a few seconds per resume per arm; 73 resumes, two arms). Repeat runs before acting on a difference: sampling noise is not separated from the prompt effect.

### Agent traces

`backend/scripts/export-agent-runs.js` drives the real agent runtime with a scripted model through a seeded scenario mix (the default; synthetic traces, not model
measurements) or, with `--source mongo` and `MONGODB_URI`, exports real AgentRun documents from a test or staging database. Use `AI_LAB_TRACES_FILE=<file>` to analyse an export.

## Environment variables

| variable | effect |
|---|---|
| `AI_LAB_FAST` | small bootstrap sizes, for CI |
| `AI_LAB_SCORES` | path (relative to `ai_service/`) of a saved score file; without it, notebook 02 scores live on the stub |
| `AI_LAB_FAIRNESS_SCORES` / `AI_LAB_FAIRNESS_SCORES_MASKED` | saved counterfactual scores for notebook 03, masking OFF and ON (otherwise both are scored live on the stub) |
| `MASK_PROTECTED_ATTRIBUTES` | `false`, `0`, `off` or `no` turns the pre-scoring mask of name, contact details and graduation year off (on by default; read by both the Node API and this service) |
| `AI_LAB_AB_FILE` | a `prompt-ab.js` output for notebook 04 (otherwise run live with the environment's provider) |
| `AI_LAB_TRACES_FILE` | an `export-agent-runs.js` output for notebook 05 (otherwise generated live) |
| `AI_LAB_EXPORT` | where notebook 02 writes the calibration JSON (default: the backend path the app reads) |
