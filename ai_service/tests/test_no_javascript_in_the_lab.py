"""The lab and its notebooks run on the ai_service package alone: no subprocess, no node, no JavaScript bridge."""

import json
import re

from ai_service.lab.data import LAB

FORBIDDEN = re.compile(r"subprocess|score-cli|prompt-ab\.js|export-agent-runs|\bnode\b|os\.system|Popen", re.IGNORECASE)


def test_no_lab_module_calls_javascript():
    for path in (LAB / "src" / "ai_service" / "lab").glob("*.py"):
        hits = FORBIDDEN.findall(path.read_text(encoding="utf8"))
        # comments and docstrings may NAME the JavaScript they were proven against; calling it needs one of the call patterns
        calls = [h for h in hits if h.lower() in ("subprocess", "os.system", "popen")]
        assert not calls, f"{path.name} runs a subprocess: {calls}"


def test_no_notebook_cell_calls_javascript():
    for path in sorted((LAB / "notebooks").glob("*.ipynb")):
        for cell in json.loads(path.read_text(encoding="utf8"))["cells"]:
            if cell["cell_type"] == "code":
                hits = FORBIDDEN.findall("".join(cell["source"]))
                assert not hits, f"{path.name} reaches for JavaScript: {hits}"


def test_the_bridge_module_is_gone():
    assert not (LAB / "src" / "ai_service" / "lab" / "bridge.py").exists()
