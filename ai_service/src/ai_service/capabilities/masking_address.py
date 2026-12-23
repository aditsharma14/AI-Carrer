"""Street addresses (audit round 1, finding M5; round 2: unit, plot and house-number forms, post boxes, longer sentences). Mirrors
backend/src/ai/privacy/maskAddress.js one to one.

Deliberately narrow: the city and state are left (signal, not noise), as are UK-style and 4-digit postal codes. No \\b, \\w or \\d: the two
regex engines disagree on those.
"""

from __future__ import annotations

import re

from ai_service.capabilities.masking_chars import _fold, _is_upper, _trim

ADDRESS = "[ADDRESS]"

_STREET_WORDS = {
    "street", "st", "road", "rd", "avenue", "ave", "lane", "ln", "drive", "dr", "boulevard", "blvd", "highway", "hwy",
    "rue", "via", "calle", "avenida", "rua", "strada",
    "terrace", "ter", "place", "pl", "court", "ct", "way", "close", "crescent", "cres", "row", "square", "sq", "loop", "circle", "cir",
    "parkway", "pkwy", "trail", "alley", "mews", "gardens", "gdns", "grove", "plaza",
}  # fmt: skip
_COMMON_STREET_WORDS = {
    "terrace", "ter", "place", "pl", "court", "ct", "way", "close", "crescent", "cres", "row", "square", "sq", "loop", "circle", "cir",
    "parkway", "pkwy", "trail", "alley", "mews", "gardens", "gdns", "grove", "plaza",
}  # fmt: skip
_NAME_AFTER_STREET_WORDS = {"rue", "via", "calle", "avenida", "rua", "strada"}
_STREET_SUFFIXES = ["straße", "strasse", "gasse", "allee", "platz"]
_UNIT_WORDS = {"flat", "apt", "apartment", "unit", "suite", "ste", "plot", "door", "floor", "block", "sector", "room", "house", "no", "hno"}
_DIRECTIONS = {"n", "s", "e", "w", "ne", "nw", "se", "sw"}
_SEGMENT_BREAK = re.compile(r"([,|•·;])")
_HOUSE = re.compile(r"([0-9]+)(?:[/-][0-9A-Za-z]{1,3})?[A-Za-z]?")
_YEAR_LIKE = re.compile(r"(?:19|20)[0-9]{2}")
_POSTAL = re.compile(r"[0-9]{5,6}|[0-9]{5}-[0-9]{4}")
_MAX_SEGMENT_WORDS = 8


def _strip_dots(w: str) -> str:
    return w.rstrip(".")


def _is_house_number(w: str) -> bool:
    m = _HOUSE.fullmatch(w)
    return m is not None and 1 <= len(m.group(1)) <= 5


def _is_year_like(w: str) -> bool:
    return _YEAR_LIKE.fullmatch(w) is not None


def _is_street_word(w: str) -> bool:
    f = _fold(_strip_dots(w))
    return f in _STREET_WORDS or any(len(f) > len(s) and f.endswith(s) for s in _STREET_SUFFIXES)


def _number_belongs_to_street(words: list[str], s: int, n: int, strict: bool) -> bool:
    if strict and _is_year_like(words[n]):
        return False
    word = _fold(_strip_dots(words[s]))
    if n < s:
        if word not in _COMMON_STREET_WORDS:
            return s - n <= 5
        return s - n <= 3 and all(w != "" and _is_upper(w[0]) for w in words[n + 1 : s])
    if word in _COMMON_STREET_WORDS or _is_year_like(words[n]):
        return False
    return n - s <= (3 if word in _NAME_AFTER_STREET_WORDS else 2)


def _is_street_segment(words: list[str]) -> bool:
    if len(words) < 2 or len(words) > _MAX_SEGMENT_WORDS:
        return False
    streets = [i for i, w in enumerate(words) if _is_street_word(w)]
    numbers = [i for i, w in enumerate(words) if _is_house_number(w)]
    return any(_number_belongs_to_street(words, s, n, False) for s in streets for n in numbers)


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


def _words(segment: str) -> list[str]:
    return [w for w in _trim(segment).split(" ") if w]


def _is_address_segment(segment: str) -> bool:
    words = _words(segment)
    return _is_street_segment(words) or _is_postal_segment(words) or _is_post_box(words)


def _segment_kind(segment: str) -> str:
    if _is_address_segment(segment):
        return "address"
    words = _words(segment)
    if len(words) > _MAX_SEGMENT_WORDS:
        return "long"
    if _is_unit_segment(words):
        return "unit"
    if _is_house_only_segment(words):
        return "house"
    return "bare" if _is_bare_street_segment(words) else ""


def _address_spans(words: list[str]) -> list[list[int]]:
    spans: list[list[int]] = []
    for s, w in enumerate(words):
        if not _is_street_word(w):
            continue
        near = [n for n, x in enumerate(words) if _is_house_number(x) and _number_belongs_to_street(words, s, n, True)]
        if not near:
            continue
        n = near[0]
        for b in near[1:]:
            n = n if abs(n - s) <= abs(b - s) else b
        end = max(n, s)
        if end + 1 < len(words) and _fold(_strip_dots(words[end + 1])) in _DIRECTIONS:
            end += 1
        spans.append([min(n, s), end])
    merged: list[list[int]] = []
    for span in sorted(spans, key=lambda x: x[0]):
        if merged and span[0] <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], span[1])
        else:
            merged.append([span[0], span[1]])
    return merged


_TAIL_PUNCT = re.compile(r"[.;:!?)\"']+$")


def _mask_long_segment(segment: str) -> str:
    words = segment.split(" ")
    spans = _address_spans(words)
    if not spans:
        return segment
    out: list[str] = []
    i = 0
    while i < len(words):
        span = next((s for s in spans if s[0] == i), None)
        if span is None:
            out.append(words[i])
            i += 1
            continue
        tail = _TAIL_PUNCT.search(words[span[1]])
        out.append(ADDRESS + (tail.group(0) if tail else ""))
        i = span[1] + 1
    return " ".join(out)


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

    if kind == "bare" and near(2, ["address", "unit", "house"]):
        return _replace_core(segment)
    if kind == "house" and near(1, ["bare"]):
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
