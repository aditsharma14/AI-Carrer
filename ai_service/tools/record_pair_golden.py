"""Record tests/goldens/pair_scores.golden.json from the JavaScript scoring (backend/scripts/score-cli.js) on the stub embedder.

A maintenance tool, run by hand when the scoring or the masking changes on the JavaScript side (the JavaScript is the reference
until it is deleted): python tools/record_pair_golden.py. tests/test_scoring.py compares ai_service.lab.scoring with the file.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from ai_service.lab.data import REPO, load_dataset
from ai_service.lab.fairness import build_pairs, variants_for

OUT = Path(__file__).resolve().parents[1] / "tests" / "goldens" / "pair_scores.golden.json"
N_RESUMES = 10


def run_js(pairs, mask):
    env = {**os.environ, "EMBEDDING_PROVIDER": "stub", "MASK_PROTECTED_ATTRIBUTES": "true" if mask else "false"}
    payload = "".join(json.dumps({"id": p["id"], "resume": p["resume"], "job": p["job"]}) + "\n" for p in pairs)
    done = subprocess.run(
        ["node", str(REPO / "backend" / "scripts" / "score-cli.js")],
        input=payload,
        capture_output=True,
        text=True,
        encoding="utf8",
        cwd=REPO / "backend",
        env=env,
        timeout=600,
        check=False,
    )
    rows = [json.loads(line) for line in done.stdout.splitlines() if line.startswith("{")]
    if done.returncode != 0 or len(rows) != len(pairs):
        raise RuntimeError(f"score-cli failed: {done.stderr[-500:]}")
    return {r["id"]: [r["semantic"], r["pairwise"]] for r in rows}


def main():
    ds = load_dataset()
    resumes = ds["resumes"][:N_RESUMES]
    variants = [v for r in resumes for v in variants_for(r)]
    pairs = build_pairs(resumes, ds["jobs"], variants)
    doc = {
        "note": "Scores from backend/scripts/score-cli.js with EMBEDDING_PROVIDER=stub; [semantic, pairwise] per pair id.",
        "resumes": {p["id"].split("|")[0] + "|" + p["id"].split("|")[1]: p["resume"] for p in pairs},
        "jobs": {
            j["id"]: {"title": j["title"], "description": j["description"], "requiredSkills": j["requiredSkills"]} for j in ds["jobs"]
        },
        "ids": [p["id"] for p in pairs],
        "masked": run_js(pairs, True),
        "unmasked": run_js(pairs, False),
    }
    OUT.write_text(json.dumps(doc, separators=(",", ":")) + "\n", encoding="utf8")
    print(f"recorded {len(pairs)} pairs x 2 modes -> {OUT} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
