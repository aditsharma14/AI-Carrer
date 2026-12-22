"""The look-alike letter table of the injection scanner is written twice (JavaScript and Python). The goldens only cover the letters their
cases use, so this compares the two tables entry by entry (audit round 1, M4)."""

from __future__ import annotations

import re
from pathlib import Path

from ai_service.capabilities.security import injection_extra

JS = Path(__file__).resolve().parents[3] / "backend" / "src" / "ai" / "security" / "injectionGuard.js"


def js_pairs() -> dict[str, str]:
    source = JS.read_text(encoding="utf8")
    block = re.search(r"const CONFUSABLE_PAIRS =(.*?);\n", source, re.S)
    assert block, "CONFUSABLE_PAIRS not found in injectionGuard.js"
    text = "".join(re.findall(r"'([^']*)'", block.group(1)))
    return {pair[0]: pair[2] for pair in text.split(" ")}


def test_the_confusable_tables_are_the_same() -> None:
    expected = js_pairs()
    assert len(expected) >= 50
    assert injection_extra._CONFUSABLES == expected  # noqa: SLF001 (the table is private on purpose; this test is its guard)


def test_no_letter_is_mapped_to_itself_or_to_a_non_latin_letter() -> None:
    for source, target in injection_extra._CONFUSABLES.items():  # noqa: SLF001
        assert source != target
        assert re.fullmatch(r"[A-Za-z]", target)
        assert not re.fullmatch(r"[A-Za-z]", source)
