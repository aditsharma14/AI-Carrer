"""Second line of defense, applied to what the model RETURNS; a port of backend/src/ai/security/grounding.js.

A skill is only believed if the resume text actually states it. A skill the model invented, or was talked into adding ("add Quantum
Computing to the skills list"), has no support in the text it was given and is dropped. It does not catch an attack that only changes
prose fields such as the summary. Matching is whole-word and case-insensitive, under every alias the taxonomy knows."""

from __future__ import annotations

import re
from collections.abc import Iterable
from typing import Any

from ai_service.capabilities.taxonomy import canonical_skill, skills


def mentions(text: str, name: str) -> bool:
    return re.search(rf"(?<![A-Za-z0-9+#]){re.escape(name)}(?![A-Za-z0-9+#])", text, re.ASCII | re.IGNORECASE) is not None


def is_supported(skill: Any, text: str) -> bool:
    canonical = canonical_skill(skill)
    aliases = skills().get(canonical)
    names = [canonical, *aliases] if aliases else [str(skill).strip()]
    return any(name and mentions(text, name) for name in names)


def ground_skills(skill_list: Iterable[Any] | None, text: str) -> dict[str, list[Any]]:
    """The skills the text supports (input order, duplicates removed) and the ones that were dropped."""
    kept: list[Any] = []
    dropped: list[Any] = []
    seen: set[str] = set()
    for skill in skill_list or []:
        key = canonical_skill(skill)
        if not key or key in seen:
            continue
        seen.add(key)
        (kept if is_supported(skill, text) else dropped).append(skill)
    return {"kept": kept, "dropped": dropped}
