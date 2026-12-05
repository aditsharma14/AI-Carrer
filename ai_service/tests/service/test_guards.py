from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

from ai_service.service.guards import DATABASE_DISTRIBUTIONS, drivers_in_dependency_closure, installed_database_drivers

SRC = Path(__file__).resolve().parents[2] / "src"


def test_no_database_driver_is_in_the_services_dependency_closure():
    # The whole-environment check runs against the built image in CI (python -m ai_service.service.guards); here the closure is
    # checked, so a developer's unrelated global packages cannot fail it.
    assert drivers_in_dependency_closure() == []


def test_the_guard_runs_as_a_module_the_way_ci_runs_it_in_the_image():
    out = subprocess.run([sys.executable, "-m", "ai_service.service.guards"], capture_output=True, text=True, check=False)
    assert out.returncode in (0, 1)  # 1 only when this machine's Python has unrelated drivers; the message names them
    assert out.stdout.startswith("ok") or "database drivers installed" in out.stderr


def test_the_guard_actually_detects_a_driver(monkeypatch):
    class Fake:
        metadata = {"Name": "PyMongo"}

    monkeypatch.setattr("importlib.metadata.distributions", lambda: [Fake()])
    assert installed_database_drivers() == ["pymongo"]


def test_no_requirements_file_names_a_database_driver():
    root = Path(__file__).resolve().parents[2]
    for f in root.glob("requirements*.txt"):
        for line in f.read_text(encoding="utf8").splitlines():
            name = re.split(r"[<>=!~\[; ]", line.strip(), maxsplit=1)[0].lower().replace("_", "-")
            assert name not in DATABASE_DISTRIBUTIONS, f"{f.name} names {name}"


def test_no_source_file_imports_a_database_module():
    banned = re.compile(
        r"^\s*(?:import|from)\s+(pymongo|motor|mongoengine|redis|psycopg2?|sqlalchemy|asyncpg|mysql|pymysql)\b", re.MULTILINE
    )
    for path in SRC.rglob("*.py"):
        assert not banned.search(path.read_text(encoding="utf8")), path
