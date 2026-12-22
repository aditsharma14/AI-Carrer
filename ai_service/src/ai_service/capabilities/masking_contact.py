"""Phone numbers and street addresses (audit round 1, finding M5). Mirrors backend/src/ai/privacy/maskContact.js one to one.

Deliberately narrow: the city and state are left (signal, not noise), as are UK-style and 4-digit postal codes, numbers written
as words, and numbers separated by spaces only. No \\b, \\w or \\d: the two regex engines disagree on those.
"""

from __future__ import annotations

import re
from collections.abc import Callable

from ai_service.capabilities.masking_chars import _fold, _is_letter, _is_upper, _trim

PHONE = "[PHONE]"
ADDRESS = "[ADDRESS]"

_PHONE_RE = re.compile(r"[+(]?[0-9]+(?:[ .)(-]{1,2}[0-9]+)*")
_INSIDE_WORD_BEFORE = "@/_#$"
_INSIDE_WORD_AFTER = "@/_%"
_DIGITS = re.compile(r"[0-9]+")


def _is_alnum(ch: str) -> bool:
    return _is_letter(ch) or "0" <= ch <= "9"


def _is_year_group(g: str) -> bool:
    return len(g) == 4 and (g.startswith("19") or g.startswith("20"))


# (groups, plus, paren, dash, dot) -> True when the shape is NOT a phone number, despite enough digits
_NOT_A_PHONE: list[Callable[[list[str], bool, bool, bool, bool], bool]] = [
    lambda g, plus, paren, dash, dot: not plus and not paren and not dash and not dot,
    lambda g, plus, paren, dash, dot: len(g) < 2 and not plus,
    lambda g, plus, paren, dash, dot: dot and not plus and not paren and not dash and len(g) > 4,
    lambda g, plus, paren, dash, dot: not plus and not paren and len(g[0]) <= 3 and all(len(x) == 3 for x in g[1:]),
    lambda g, plus, paren, dash, dot: not plus and not paren and all(_is_year_group(x) for x in g),
]


def _looks_like_phone(m: str) -> bool:
    groups = _DIGITS.findall(m)
    digits = sum(len(g) for g in groups)
    plus, paren, dash, dot = m[0] == "+", "(" in m, "-" in m, "." in m
    if digits < 7 or digits > 15:
        return False
    if len(groups) == 2 and len(groups[0]) == 3 and len(groups[1]) == 4 and (dash or dot):
        return True
    if digits < 9:
        return False
    return not any(rule(groups, plus, paren, dash, dot) for rule in _NOT_A_PHONE)


def mask_phones(text: str) -> str:
    def repl(match: re.Match[str]) -> str:
        m = match.group(0)
        off = match.start()
        before = text[off - 1] if off > 0 else ""
        after = text[off + len(m)] if off + len(m) < len(text) else ""
        if before and ((_is_alnum(before) and m[0] not in "+(") or before in _INSIDE_WORD_BEFORE):
            return m
        if after and (_is_alnum(after) or after in _INSIDE_WORD_AFTER):
            return m
        return PHONE if _looks_like_phone(m) else m

    return _PHONE_RE.sub(repl, text)


_STREET_WORDS = {
    "street", "st", "road", "rd", "avenue", "ave", "lane", "ln", "drive", "dr", "boulevard", "blvd", "highway", "hwy",
    "rue", "via", "calle", "avenida", "rua", "strada",
}  # fmt: skip
_STREET_SUFFIXES = ["straße", "strasse", "gasse", "allee", "platz"]
_SEGMENT_BREAK = re.compile(r"([,|•·;])")
_HOUSE = re.compile(r"[0-9]+[A-Za-z]?")
_POSTAL = re.compile(r"[0-9]{5,6}|[0-9]{5}-[0-9]{4}")


def _strip_dots(w: str) -> str:
    return w.rstrip(".")


def _is_house_number(w: str) -> bool:
    if not _HOUSE.fullmatch(w):
        return False
    n = len(w) - (1 if w[-1].isalpha() and w[-1].isascii() else 0)
    return 1 <= n <= 5


def _is_street_word(w: str) -> bool:
    f = _fold(_strip_dots(w))
    return f in _STREET_WORDS or any(len(f) > len(s) and f.endswith(s) for s in _STREET_SUFFIXES)


def _is_street_segment(words: list[str]) -> bool:
    if len(words) < 2 or len(words) > 8:
        return False
    streets = [i for i, w in enumerate(words) if _is_street_word(w)]
    numbers = [i for i, w in enumerate(words) if _is_house_number(w)]
    return any((n < s and s - n <= 5) or (n > s and n - s <= 2) for s in streets for n in numbers)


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


def _is_address_segment(segment: str) -> bool:
    words = [w for w in _trim(segment).split(" ") if w]
    return _is_street_segment(words) or _is_postal_segment(words)


def _mask_address_line(line: str) -> str:
    parts = _SEGMENT_BREAK.split(line)
    changed = False
    for i in range(0, len(parts), 2):
        if not _is_address_segment(parts[i]):
            continue
        core = _trim(parts[i])
        lead = parts[i].find(core)
        parts[i] = parts[i][:lead] + ADDRESS + parts[i][lead + len(core) :]
        changed = True
    return "".join(parts) if changed else line


def mask_addresses(text: str) -> str:
    return "\n".join(_mask_address_line(line) for line in text.split("\n"))


def mask_contact_details(text: str) -> str:
    return mask_addresses(mask_phones(text))
