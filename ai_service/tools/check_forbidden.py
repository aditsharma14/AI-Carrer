"""Fail if the `openai` or `anthropic` packages appear in any requirements file, Python import, or Node dependency.

Providers are called over plain HTTP or through their own official SDKs (groq, huggingface_hub, ollama). Usage:
``python tools/check_forbidden.py [repo root]``; exit status 1 and a list of offenders when a violation is found.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

FORBIDDEN = ("openai", "anthropic")
SKIP_DIRS = {"node_modules", ".git", ".venv", "venv", "__pycache__", ".mypy_cache", ".ruff_cache", "dist", "build", "out"}

_NAMES = "|".join(FORBIDDEN)
REQ_LINE = re.compile(rf"^\s*(?:{_NAMES})(?:[\s\[<>=!~;@#]|$)", re.IGNORECASE)
PY_IMPORT = re.compile(rf"^\s*(?:import\s+(?:{_NAMES})\b|from\s+(?:{_NAMES})\b)", re.IGNORECASE | re.MULTILINE)
PYPROJECT_DEP = re.compile(rf"""["'](?:{_NAMES})(?:[\s\[<>=!~;@]|["'])""", re.IGNORECASE)
JS_REQUIRE = re.compile(
    rf"""(?:require\(\s*|from\s+|import\s+)["'](?:@(?:{_NAMES})(?:-ai)?/[^"']*|(?:{_NAMES})(?:/[^"']*)?)["']""", re.IGNORECASE
)


def _files(root: Path, patterns: tuple[str, ...]) -> list[Path]:
    found: list[Path] = []
    for pattern in patterns:
        found += [p for p in root.rglob(pattern) if p.is_file() and not SKIP_DIRS.intersection(p.relative_to(root).parts)]
    return sorted(set(found))


def scan(root: Path) -> list[str]:
    problems: list[str] = []
    for path in _files(root, ("requirements*.txt", "requirements*.in", "constraints*.txt")):
        for n, line in enumerate(path.read_text(encoding="utf8", errors="replace").splitlines(), 1):
            if REQ_LINE.match(line):
                problems.append(f"{path.relative_to(root)}:{n}: requirement '{line.strip()}'")
    for path in _files(root, ("pyproject.toml",)):
        for n, line in enumerate(path.read_text(encoding="utf8", errors="replace").splitlines(), 1):
            if PYPROJECT_DEP.search(line):
                problems.append(f"{path.relative_to(root)}:{n}: dependency '{line.strip()}'")
    for path in _files(root, ("*.py",)):
        text = path.read_text(encoding="utf8", errors="replace")
        for m in PY_IMPORT.finditer(text):
            if path.name == "check_forbidden.py" or path.parts[-2:] == ("tests", "test_check_forbidden.py"):
                continue
            problems.append(f"{path.relative_to(root)}:{text.count(chr(10), 0, m.start()) + 1}: import '{m.group(0).strip()}'")
    for path in _files(root, ("package.json",)):
        try:
            doc = json.loads(path.read_text(encoding="utf8"))
        except ValueError:
            continue
        for section in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
            for name in doc.get(section, {}):
                if name.lower() in FORBIDDEN or name.lower().startswith(
                    tuple(f"@{f}{suffix}/" for f in FORBIDDEN for suffix in ("", "-ai"))
                ):
                    problems.append(f"{path.relative_to(root)}: {section} lists '{name}'")
    for path in _files(root, ("*.js", "*.mjs", "*.cjs", "*.jsx", "*.ts", "*.tsx")):
        text = path.read_text(encoding="utf8", errors="replace")
        for m in JS_REQUIRE.finditer(text):
            problems.append(f"{path.relative_to(root)}:{text.count(chr(10), 0, m.start()) + 1}: import '{m.group(0).strip()}'")
    return problems


def main(argv: list[str]) -> int:
    root = Path(argv[1]) if len(argv) > 1 else Path(__file__).resolve().parents[2]
    problems = scan(root)
    if problems:
        print("Forbidden packages (openai / anthropic) found:", file=sys.stderr)
        for p in problems:
            print(f"  {p}", file=sys.stderr)
        return 1
    print(f"ok: no openai or anthropic requirement, dependency or import under {root}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
