"""Phone numbers (audit round 1, finding M5; round 2: bare 10-digit mobiles, national formats, non-ASCII digits). Mirrors
backend/src/ai/privacy/maskPhone.js one to one.

Deliberately narrow: numbers written as words, and numbers that read like lists of years or quantities, are left. No \\b, \\w or \\d: the
two regex engines disagree on those.
"""

from __future__ import annotations

import re
from collections.abc import Callable

from ai_service.capabilities.masking_chars import _fold, _is_letter

PHONE = "[PHONE]"

_PHONE_RE = re.compile(r"[+(]?[0-9]+(?:[ .)(-]{1,2}[0-9]+)*")
_INSIDE_WORD_BEFORE = "@/_#$"
_INSIDE_WORD_AFTER = "@/_%"
_DIGITS = re.compile(r"[0-9]+")
# Decimal digits of other scripts read as the ASCII digit they stand for (same ranges as the JavaScript; all are single code points).
_OTHER_DIGITS = re.compile(
    "[\u0660-\u0669\u06f0-\u06f9\u0966-\u096f\u09e6-\u09ef\u0a66-\u0a6f\u0ae6-\u0aef\u0b66-\u0b6f\u0be6-\u0bef\u0c66-\u0c6f"
    "\u0ce6-\u0cef\u0d66-\u0d6f\u0e50-\u0e59\u0ed0-\u0ed9\u0f20-\u0f29\u1040-\u1049\uff10-\uff19]"
)
_OTHER_ZEROS = [
    0x0660,
    0x06F0,
    0x0966,
    0x09E6,
    0x0A66,
    0x0AE6,
    0x0B66,
    0x0BE6,
    0x0C66,
    0x0CE6,
    0x0D66,
    0x0E50,
    0x0ED0,
    0x0F20,
    0x1040,
    0xFF10,
]
_PHONE_LABELS = [
    "tel",
    "telephone",
    "phone",
    "ph",
    "mobile",
    "mob",
    "cell",
    "call",
    "whatsapp",
    "contact",
    "fax",
    "home",
    "office",
    "work",
    "dial",
]
_MOBILE_START = "6789"
_LABEL_TAIL = " \t:.()–-"


def _fold_digit(match: re.Match[str]) -> str:
    code = ord(match.group(0))
    zero = next((z for z in _OTHER_ZEROS if z <= code < z + 10), code)
    return chr(48 + code - zero)


def _fold_digits(text: str) -> str:
    return _OTHER_DIGITS.sub(_fold_digit, text)


def _is_alnum(ch: str) -> bool:
    return _is_letter(ch) or "0" <= ch <= "9"


def _has_phone_label(text: str, off: int) -> bool:
    head = _fold(text[max(0, off - 20) : off]).rstrip(_LABEL_TAIL)
    for w in _PHONE_LABELS:
        if not head.endswith(w):
            continue
        before = len(head) - len(w) - 1
        if not _is_letter(head[before] if before >= 0 else ""):
            return True
    return False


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


def _is_bare_mobile(groups: list[str], digits: int, plus: bool) -> bool:
    if len(groups) != 1 or plus:
        return False
    g = groups[0]
    if digits == 10:
        return g[0] in _MOBILE_START
    if digits == 11:
        return g[0] == "0" and g[1] in _MOBILE_START
    return digits == 12 and g.startswith("91") and g[2] in _MOBILE_START


def _is_spaced_national(groups: list[str], digits: int, plus: bool, paren: bool, dash: bool, dot: bool) -> bool:
    if plus or paren or dash or dot or any(_is_year_group(g) for g in groups):
        return False
    if groups[0].startswith("0"):
        return 9 <= digits <= 12
    rest = groups[1:]
    return len(groups) <= 3 and len(rest) >= 1 and 10 <= digits <= 11 and len(groups[0]) >= 2 and all(len(g) >= 3 for g in rest)


def _looks_like_phone(m: str, labelled: bool) -> bool:
    groups = _DIGITS.findall(m)
    digits = sum(len(g) for g in groups)
    plus, paren, dash, dot = m[0] == "+", "(" in m, "-" in m, "." in m
    if digits < 7 or digits > 15:
        return False
    if len(groups) == 2 and len(groups[0]) == 3 and len(groups[1]) == 4 and (dash or dot):
        return True
    if labelled and not all(_is_year_group(g) for g in groups):
        return True
    if digits < 9:
        return False
    if _is_bare_mobile(groups, digits, plus) or _is_spaced_national(groups, digits, plus, paren, dash, dot):
        return True
    return not any(rule(groups, plus, paren, dash, dot) for rule in _NOT_A_PHONE)


# A bare run of digits is a quantity, not a phone, when it is not labelled and a currency or a counted noun sits next to it:
# "8500000000 rows",
# "7500000000 INR", "INR 7500000000", "$9000000000". Mirrors isQuantity in maskPhone.js.
_CURRENCY_WORDS = {
    "inr",
    "usd",
    "eur",
    "gbp",
    "rs",
    "cad",
    "aud",
    "jpy",
    "cny",
    "sgd",
    "aed",
    "rupees",
    "dollars",
    "euros",
    "crore",
    "lakh",
}
_PHONE_CONNECTORS = {
    "or",
    "and",
    "anytime",
    "after",
    "before",
    "between",
    "on",
    "at",
    "daily",
    "only",
    "any",
    "all",
    "during",
    "till",
    "until",
    "if",
    "then",
    "also",
    "for",
    "to",
    "from",
    "whatsapp",
    "preferred",
    "mobile",
    "cell",
    "office",
    "home",
    "work",
    "is",
    "in",
    "ext",
}
_NEXT_WORD = re.compile(r"^[ \t]+([A-Za-z]+)(?![A-Za-z0-9])")
_CURRENCY_BEFORE = re.compile("[$\u20b9\u00a3\u20ac][ \\t]*$")
_WORD_BEFORE = re.compile(r"([A-Za-z]+)[ \t]+$")
_BARE_MOBILE = re.compile(r"[0-9]{10,12}")


def _is_quantity(text: str, off: int, end: int) -> bool:
    nxt = _NEXT_WORD.match(text[end : end + 30])
    if nxt:
        w = nxt.group(1)
        if _fold(w) in _CURRENCY_WORDS:
            return True
        if "a" <= w[0] <= "z" and w not in _PHONE_CONNECTORS:
            return True
    head = text[max(0, off - 8) : off]
    if _CURRENCY_BEFORE.search(head):
        return True
    word = _WORD_BEFORE.search(head)
    return word is not None and _fold(word.group(1)) in _CURRENCY_WORDS


def mask_phones(text: str) -> str:
    folded = _fold_digits(text)
    out: list[str] = []
    last = 0
    for found in _PHONE_RE.finditer(folded):
        m = found.group(0)
        off = found.start()
        before = folded[off - 1] if off > 0 else ""
        after = folded[off + len(m)] if off + len(m) < len(folded) else ""
        if before and ((_is_alnum(before) and m[0] not in "+(") or before in _INSIDE_WORD_BEFORE):
            continue
        if after and (_is_alnum(after) or after in _INSIDE_WORD_AFTER):
            continue
        labelled = _has_phone_label(folded, off)
        if not labelled and _BARE_MOBILE.fullmatch(m) and _is_quantity(folded, off, off + len(m)):
            continue
        if not _looks_like_phone(m, labelled):
            continue
        out.append(text[last:off] + PHONE)
        last = off + len(m)
    return "".join(out) + text[last:]
