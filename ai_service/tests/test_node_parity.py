"""The Node calibrate() and the Python predictors must agree on the committed calibration file."""

import json
import os
import shutil
import subprocess

import numpy as np
import pytest

from ai_service.lab.calibration import PREDICT
from ai_service.lab.data import REPO

FILE = REPO / "backend" / "src" / "ai" / "calibration" / "match-calibration.json"

pytestmark = pytest.mark.skipif(shutil.which("node") is None or not FILE.exists(), reason="needs node and an exported calibration")


def node_calibrated(raws, kind, doc):
    env = {
        **os.environ,
        "EMBEDDING_PROVIDER": doc["embedding"]["provider"],
        "EMBEDDING_MODEL": doc["embedding"]["model"],
        "MONGODB_URI": "mongodb://x.invalid/x",
        "JWT_ACCESS_SECRET": "x",
        "JWT_REFRESH_SECRET": "x",
        "LOG_LEVEL": "error",
    }
    script = (
        "const {calibrateScore}=require('./src/ai/calibration/calibrate');"
        f"const out={json.dumps(list(raws))}.map(r=>calibrateScore(r,{{kind:'{kind}'}}));"
        "console.log('RESULT'+JSON.stringify(out));process.exit(0);"
    )
    done = subprocess.run(
        ["node", "-e", script],
        cwd=REPO / "backend",
        env=env,
        capture_output=True,
        text=True,
        encoding="utf8",
        errors="replace",
        timeout=60,
        check=True,
    )
    line = next(line for line in done.stdout.splitlines() if line.startswith("RESULT"))
    return json.loads(line[len("RESULT") :])


@pytest.mark.parametrize("kind", ["semantic", "pairwise"])
def test_node_and_python_agree(kind):
    doc = json.loads(FILE.read_text(encoding="utf8"))
    if kind not in doc["models"]:
        pytest.skip(f"no {kind} model")
    model = doc["models"][kind]
    raws = list(range(0, 101, 3))
    expected = np.round(PREDICT[model["method"]](model["params"], np.array(raws, dtype=float)) * 100).astype(int)
    got = node_calibrated(raws, kind, doc)
    assert all(g["calibrated"] for g in got)
    # rounding of an exact .5 can differ by one between languages; nothing else may
    assert max(abs(g["score"] - int(e)) for g, e in zip(got, expected, strict=True)) <= 1
