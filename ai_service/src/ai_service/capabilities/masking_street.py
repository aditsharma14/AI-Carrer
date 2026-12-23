"""The street-word basics of the address masker (masking_address.py): word lists, house numbers, which number belongs to which street word.
Mirrors maskStreet.js."""

from __future__ import annotations

import re

from ai_service.capabilities.masking_chars import _fold, _is_upper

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
_DIRECTIONS = {"n", "s", "e", "w", "ne", "nw", "se", "sw"}
_HOUSE = re.compile(r"([0-9]+)(?:[/-][0-9A-Za-z]{1,3})?[A-Za-z]?")
_YEAR_LIKE = re.compile(r"(?:19|20)[0-9]{2}")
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
