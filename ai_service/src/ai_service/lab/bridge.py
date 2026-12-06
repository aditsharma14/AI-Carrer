"""The scoring bridge: runs the REAL scoring code (backend/scripts/score-cli.js) on synthetic pairs."""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from .data import REPO

SCORE_CLI = REPO / "backend" / "scripts" / "score-cli.js"
BACKEND = REPO / "backend"


def score_pairs(pairs, embedding_provider="stub", embedding_model=None, timeout=600, mask=None):
    """Return {pair id: {"semantic": int, "pairwise": int}} for pairs shaped like data.labeled_pairs().

    mask=True/False sets MASK_PROTECTED_ATTRIBUTES for the scoring process (None leaves the environment alone, so the default, ON, applies).
    stdout is the result; stderr is ignored (the app's Redis client logs noise when there is no
    Redis, which this tool does not use).
    """
    env = {**os.environ, "EMBEDDING_PROVIDER": embedding_provider}
    if embedding_model:
        env["EMBEDDING_MODEL"] = embedding_model
    if mask is not None:
        env["MASK_PROTECTED_ATTRIBUTES"] = "true" if mask else "false"
    payload = "".join(json.dumps({"id": p["id"], "resume": p["resume"], "job": p["job"]}) + "\n" for p in pairs)
    done = subprocess.run(
        ["node", str(SCORE_CLI)],
        input=payload,
        capture_output=True,
        text=True,
        encoding="utf8",
        errors="replace",
        cwd=BACKEND,
        env=env,
        timeout=timeout,
        check=False,
    )
    rows = [json.loads(line) for line in done.stdout.splitlines() if line.startswith("{")]
    if done.returncode != 0 or len(rows) != len(pairs):
        raise RuntimeError(f"score-cli failed (exit {done.returncode}, {len(rows)}/{len(pairs)} rows): {done.stderr[-500:]}")
    return {r["id"]: {"semantic": r["semantic"], "pairwise": r["pairwise"]} for r in rows}


def save_scores(scores, path, provider, model):
    Path(path).write_text(json.dumps({"provider": provider, "model": model, "scores": scores}, indent=0) + "\n", encoding="utf8")


def load_scores(path):
    doc = json.loads(Path(path).read_text(encoding="utf8"))
    return doc["scores"], doc["provider"], doc["model"]


def main(argv=None):
    """python -m ai_service.lab.bridge --provider ollama --model nomic-embed-text --out data/pair-scores.json

    Scores every labeled (job, resume) pair with the production code and saves the scores, so a
    notebook can be rerun without calling an embedding model again.
    """
    import argparse

    from .data import labeled_pairs

    parser = argparse.ArgumentParser(description=main.__doc__)
    parser.add_argument("--provider", default="stub")
    parser.add_argument("--model", default=None)
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    scores = score_pairs(labeled_pairs(), args.provider, args.model)
    save_scores(scores, args.out, args.provider, args.model or ("stub" if args.provider == "stub" else "default"))
    print(f"scored {len(scores)} pairs with {args.provider} -> {args.out}")


if __name__ == "__main__":
    main()
