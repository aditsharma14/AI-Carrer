from __future__ import annotations

import json
from pathlib import Path

from tools.check_forbidden import main, scan

REPO = Path(__file__).resolve().parents[2]


def write(root: Path, rel: str, text: str) -> None:
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf8")


def test_the_repository_is_clean():
    assert scan(REPO) == []


def test_requirements_entries_are_caught(tmp_path):
    write(tmp_path, "svc/requirements.txt", "flask==3.0\nopenai==1.2.3\n")
    write(tmp_path, "svc/requirements-dev.txt", "  Anthropic>=0.30  # sdk\n")
    write(tmp_path, "svc/requirements-lab.txt", "openai[extra]\nopenai_like_but_fine==1\nanthropic\n")
    found = scan(tmp_path)
    assert len(found) == 4
    assert not any("openai_like" in f for f in found)


def test_python_imports_are_caught(tmp_path):
    write(tmp_path, "a.py", "import openai\n")
    write(tmp_path, "b.py", "from anthropic import Anthropic\n")
    write(tmp_path, "c.py", "import os\n# the word openai in a comment is fine\nname = 'anthropic'\n")
    found = scan(tmp_path)
    assert len(found) == 2 and not any("c.py" in f for f in found)


def test_pyproject_and_node_are_caught(tmp_path):
    write(tmp_path, "p/pyproject.toml", '[project]\ndependencies = [\n  "flask>=3",\n  "openai>=1",\n]\n')
    write(
        tmp_path,
        "n/package.json",
        json.dumps({"dependencies": {"express": "5", "openai": "^4"}, "devDependencies": {"@anthropic-ai/sdk": "1"}}),
    )
    write(tmp_path, "n/x.js", "const a = require('openai');\nimport b from \"@anthropic-ai/sdk\";\n")
    found = scan(tmp_path)
    assert any("pyproject" in f for f in found)
    assert any("dependencies lists 'openai'" in f for f in found)
    assert any("devDependencies lists '@anthropic-ai/sdk'" in f for f in found)
    assert sum("x.js" in f for f in found) == 2  # require('openai') and the scoped @anthropic-ai/sdk


def test_main_exit_status(tmp_path, capsys):
    write(tmp_path, "requirements.txt", "flask\n")
    assert main(["x", str(tmp_path)]) == 0
    write(tmp_path, "requirements.txt", "openai\n")
    assert main(["x", str(tmp_path)]) == 1
    assert "requirements.txt:1" in capsys.readouterr().err


def test_a_folder_named_like_a_source_file_is_not_read_as_one(tmp_path):
    # e2e/browser/__screenshots__/visual.spec.js/ is a folder of images; the scan used to crash on it
    (tmp_path / "shots" / "visual.spec.js").mkdir(parents=True)
    write(tmp_path, "shots/visual.spec.js/home.png.txt", "x")
    (tmp_path / "pkg" / "requirements.txt").mkdir(parents=True)
    write(tmp_path, "svc/requirements.txt", "openai==1\n")
    assert len(scan(tmp_path)) == 1
