# ai-lab

The evaluation lab for AI-Carrer. **Python produces analyses and artifacts; the Node application consumes them** and stays
the system of record. Nothing here is needed at runtime: the one artifact the app reads is a small JSON file
(`backend/src/ai/calibration/match-calibration.json`), and the app falls back to the raw score if it is missing.

Rules of the lab:

- **Synthetic data only** (`backend/eval/data` and data generated from it). No real personal data, ever.
- **Every number in a report comes from a script or an executed notebook** in this repo. `docs/AI_LAB_RESULTS.md` is generated, not typed.
- **The real scoring code is measured, not re-implemented**: `backend/scripts/score-cli.js` is a Node CLI that prints the production match
  scores for (resume, job) pairs read as JSON lines, and `ai_lab.bridge` calls it.
- Dependencies are pinned in `requirements.txt`. Python 3.11 or newer (developed on 3.13). Node 22 is needed for the scoring bridge.

## Layout

| path | what |
|---|---|
| `ai_lab/` | importable package: `data` (loading), `metrics` (Brier, ECE), `stats` (bootstrap, permutation tests), `calibration`, `bridge` (scoring CLI), `report`/`render` (generated report) |
| `notebooks/` | `01_retrieval_statistics`, `02_score_calibration` |
| `tests/` | pytest with known-answer cases |
| `data/` | saved pair scores from a real embedding model, so a notebook can rerun without calling one |

## Setup

Windows PowerShell:

```powershell
cd ai-lab
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt     # also installs ai_lab itself (editable)
cd ..\backend; npm ci; cd ..\ai-lab           # the scoring bridge needs the backend's node_modules
```

Linux / macOS:

```bash
cd ai-lab
python3 -m venv .venv && source .venv/bin/activate
python -m pip install -r requirements.txt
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
python -m ai_lab.bridge --provider ollama --model nomic-embed-text --out data/pair-scores.ollama.json
# 2. execute the notebooks against them; notebook 02 writes backend/src/ai/calibration/match-calibration.json
AI_LAB_SCORES=data/pair-scores.ollama.json python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/01_retrieval_statistics.ipynb
AI_LAB_SCORES=data/pair-scores.ollama.json python -m jupyter nbconvert --to notebook --execute --output-dir out/executed notebooks/02_score_calibration.ipynb
# 3. regenerate the report from the results the notebooks saved
python -m ai_lab.render
```

Notebook 01 analyses the newest committed retrieval measurement that used a real embedding model (`docs/measurements/retrieval-*.json`).

## Environment variables

| variable | effect |
|---|---|
| `AI_LAB_FAST` | small bootstrap sizes, for CI |
| `AI_LAB_SCORES` | path (relative to `ai-lab/`) of a saved score file; without it, notebook 02 scores live on the stub |
| `AI_LAB_EXPORT` | where notebook 02 writes the calibration JSON (default: the backend path the app reads) |
