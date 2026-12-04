"""Notebook results and the generated report. Every number in docs/AI_LAB_RESULTS.md comes from here."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

from .data import REPO

OUT = Path(__file__).resolve().parents[1] / "out"
FIGURES = REPO / "docs" / "figures" / "ai-lab"


def save_result(name, result):
    """A notebook's machine-readable result: written by the notebook, read by render_report."""
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / f"{name}.json").write_text(json.dumps(result, indent=2, default=float) + "\n", encoding="utf8")


def save_figure(fig, name):
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"{name}.png"
    fig.savefig(path, dpi=110, bbox_inches="tight")
    return path


def load_result(name):
    return json.loads((OUT / f"{name}.json").read_text(encoding="utf8"))


def publish_figures():
    FIGURES.mkdir(parents=True, exist_ok=True)
    for png in OUT.glob("*.png"):
        shutil.copy(png, FIGURES / png.name)
