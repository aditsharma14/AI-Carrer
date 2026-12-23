"""Street addresses (audit round 1, finding M5; round 2: unit, plot and house-number forms, post boxes, longer sentences). Mirrors
backend/src/ai/privacy/maskAddress.js one to one.

Deliberately narrow: the city and state are left (signal, not noise), as are UK-style and 4-digit postal codes. No \\b, \\w or \\d: the two
regex engines disagree on those.
"""

from __future__ import annotations

import re

from ai_service.capabilities.masking_chars import _fold, _is_upper, _trim
from ai_service.capabilities.masking_spans import _NAME_PARTICLES, _address_spans, _mask_long_segment
from ai_service.capabilities.masking_street import (
    _DIRECTIONS,
    _MAX_SEGMENT_WORDS,
    _is_house_number,
    _is_street_segment,
    _is_street_word,
    _is_year_like,
    _strip_dots,
)

ADDRESS = "[ADDRESS]"

_UNIT_WORDS = {
    "flat",
    "apt",
    "apartment",
    "unit",
    "suite",
    "ste",
    "plot",
    "door",
    "floor",
    "block",
    "sector",
    "room",
    "house",
    "no",
    "hno",
    "h.no",
    "dno",
    "d.no",
}
# A house label with a compound number ("H.No. 12-3/4", "D.No 5-9-12") is an address by itself when a locality follows it.
_HOUSE_LABELS = {"house", "hno", "h.no", "dno", "d.no", "door"}
_COMPOUND_NUMBER = re.compile(r"[0-9]+(?:[/-][0-9A-Za-z]{1,3}){1,3}")
_PLAIN_NUMBER = re.compile(r"[0-9]{1,5}")
_NUMBERISH = re.compile(r"[0-9][0-9/-]*[A-Za-z]?[.,]?")
_SEGMENT_BREAK = re.compile(r"([,|•·;])")
_POSTAL = re.compile(r"[0-9]{5,6}|[0-9]{5}-[0-9]{4}")


def _is_postal_segment(spoken: list[str]) -> bool:
    if len(spoken) < 2 or len(spoken) > 5:
        return False
    words = [_strip_dots(w) for w in spoken]
    codes = [w for w in words if _POSTAL.fullmatch(w)]
    if len(codes) != 1:
        return False
    if any(w != codes[0] and any("0" <= c <= "9" for c in w) for w in words):
        return False
    return all(w == codes[0] or (len(w) == 2 and _is_upper(w[0]) and _is_upper(w[1])) or _is_upper(w[0]) for w in words)


def _is_post_box(words: list[str]) -> bool:
    if len(words) != 3 or _fold(_strip_dots(words[0])) not in ("po", "p.o") or _fold(words[1]) != "box":
        return False
    return re.fullmatch(r"[0-9]+", words[2]) is not None


def _is_unit_segment(words: list[str]) -> bool:
    if len(words) < 2 or len(words) > 4:
        return False

    def is_unit_word(w: str) -> bool:
        return _fold(_strip_dots(w)) in _UNIT_WORDS

    return is_unit_word(words[0]) and all(is_unit_word(w) for w in words[1:-1]) and _is_house_number(words[-1])


def _is_house_only_segment(words: list[str]) -> bool:
    return len(words) == 1 and _is_house_number(words[0]) and re.search(r"[/A-Za-z-]", words[0]) is not None


def _is_bare_street_segment(words: list[str]) -> bool:
    if len(words) < 2 or len(words) > 4 or not _is_street_word(words[-1]):
        return False
    return all(_is_upper(w[0]) and not any("0" <= c <= "9" for c in w) for w in words)


def _is_plain_number_segment(words: list[str]) -> bool:
    return len(words) == 1 and _PLAIN_NUMBER.fullmatch(words[0]) is not None and not _is_year_like(words[0])


def _is_compound_house_segment(words: list[str]) -> bool:
    return len(words) >= 2 and _fold(_strip_dots(words[0])) in _HOUSE_LABELS and _COMPOUND_NUMBER.fullmatch(words[-1]) is not None


def _words(segment: str) -> list[str]:
    return [w for w in _trim(segment).split(" ") if w]


def _is_whole_address(words: list[str]) -> bool:
    spans = _address_spans(words, False)
    if len(spans) != 1:
        return False
    lo, hi = spans[0]

    def unit(w: str) -> bool:
        return _fold(_strip_dots(w)) in _UNIT_WORDS or _NUMBERISH.fullmatch(w) is not None

    def after(w: str) -> bool:
        return unit(w) or _fold(_strip_dots(w)) in _DIRECTIONS or _fold(w) in _NAME_PARTICLES or _is_upper(w[0])

    return all(unit(w) or w.endswith(":") for w in words[:lo]) and all(after(w) for w in words[hi + 1 :])


def _is_address_segment(segment: str) -> bool:
    words = _words(segment)
    return (_is_street_segment(words) and _is_whole_address(words)) or _is_postal_segment(words) or _is_post_box(words)


def _segment_kind(segment: str) -> str:
    if _is_address_segment(segment):
        return "address"
    words = _words(segment)
    if len(words) > _MAX_SEGMENT_WORDS or _is_street_segment(words):
        return "long"
    if _is_unit_segment(words):
        return "unit"
    if _is_house_only_segment(words):
        return "house"
    if _is_plain_number_segment(words):
        return "num"
    if _is_compound_house_segment(words):
        return "compound"
    return "bare" if _is_bare_street_segment(words) else ""


def _replace_core(segment: str) -> str:
    core = _trim(segment)
    lead = segment.find(core)
    return segment[:lead] + ADDRESS + segment[lead + len(core) :]


def _mask_segment(segment: str, kinds: list[str], k: int) -> str:
    kind = kinds[k]
    if kind == "address":
        return _replace_core(segment)
    if kind == "long":
        return _mask_long_segment(segment)

    def near(reach: int, wanted: list[str]) -> bool:
        lo = max(0, k - reach)
        return any(j + lo != k and x in wanted for j, x in enumerate(kinds[lo : k + reach + 1]))

    after = kinds[k + 1] if k + 1 < len(kinds) else None
    if kind == "bare" and (near(2, ["address", "unit", "house"]) or (k > 0 and kinds[k - 1] == "num")):
        return _replace_core(segment)
    if (
        (kind == "house" and near(1, ["bare"]))
        or (kind == "num" and after == "bare")
        or (kind == "unit" and near(1, ["unit"]))
        or (kind == "compound" and after is not None)
    ):
        return _replace_core(segment)
    return segment


def _mask_address_line(line: str) -> str:
    parts = _SEGMENT_BREAK.split(line)
    kinds = [_segment_kind(p) for p in parts[::2]]
    changed = False
    for k in range(len(kinds)):
        masked = _mask_segment(parts[k * 2], kinds, k)
        if masked != parts[k * 2]:
            parts[k * 2] = masked
            changed = True
    return "".join(parts) if changed else line


def mask_addresses(text: str) -> str:
    return "\n".join(_mask_address_line(line) for line in text.split("\n"))
