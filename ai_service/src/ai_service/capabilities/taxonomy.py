"""The skill vocabulary. The data (`skills_taxonomy.json`) is exported from backend/src/ai/skills/taxonomy.js by
backend/scripts/record-goldens.js, so there is one source while both runtimes exist; `canonical_skill` ports its logic."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from importlib import resources

_NORM = re.compile(r"[^a-z0-9+#]")


def norm(s: object) -> str:
    return _NORM.sub("", str(s).lower())


@lru_cache(maxsize=1)
def skills() -> dict[str, list[str]]:
    loaded: dict[str, list[str]] = json.loads(
        (resources.files("ai_service.capabilities") / "skills_taxonomy.json").read_text(encoding="utf8")
    )
    return loaded


@lru_cache(maxsize=1)
def _alias_to_canonical() -> dict[str, str]:
    table: dict[str, str] = {}
    for canonical, aliases in skills().items():
        table[norm(canonical)] = canonical
        for alias in aliases:
            table[norm(alias)] = canonical
    return table


def canonical_skill(name: object) -> str:
    """Any skill string to its canonical name; unknown strings pass through normalised so they can still match themselves."""
    key = norm(name)
    return _alias_to_canonical().get(key) or key
