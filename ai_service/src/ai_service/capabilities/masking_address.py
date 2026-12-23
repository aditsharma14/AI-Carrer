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
_DIRECTIONS = {"n", "s", "e", "w", "ne", "nw", "se", "sw"}
# A street word inside a sentence is an address only after a cue ("lives at 12 Baker Street") and before the end of the clause, a
# connector or a capitalised word (the city). Mirrors maskAddress.js.
_CUE_WORDS = {
    "at",
    "on",
    "in",
    "to",
    "from",
    "near",
    "address",
    "lives",
    "live",
    "living",
    "located",
    "off",
    "behind",
    "opposite",
    "beside",
    "by",
    "of",
    "c/o",
    "moved",
    "relocated",
    "shipped",
    "send",
    "sent",
    "reside",
    "resides",
    "residing",
    "based",
    "visit",
    "visited",
}
_CONNECTOR_WORDS = {
    "and",
    "in",
    "near",
    "on",
    "at",
    "to",
    "for",
    "or",
    "with",
    "the",
    "from",
    "is",
    "was",
    "since",
    "until",
    "by",
    "off",
    "next",
    "opposite",
    "behind",
}
_NAME_PARTICLES = {"de", "la", "le", "del", "du", "des", "di", "da", "el", "los", "las", "von", "van"}
_NUMBERISH = re.compile(r"[0-9][0-9/-]*[A-Za-z]?[.,]?")
_CLAUSE_END = re.compile(r"[.,;:!?)\"']$")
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


def _address_spans(words: list[str], strict: bool = True) -> list[list[int]]:
    spans: list[list[int]] = []
    for s, w in enumerate(words):
        if not _is_street_word(w):
            continue
        near = [n for n, x in enumerate(words) if _is_house_number(x) and _number_belongs_to_street(words, s, n, strict)]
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


def _span_reads_as_address(words: list[str], span: list[int]) -> bool:
    a, b = span
    prior = "" if a == 0 else _fold(words[a - 1]).lower()
    # "and" cues only a street word that is not also an ordinary word ("and 350 5th Avenue", not "and 3 Drive connectors")
    plain = prior == "and" and not any(_fold(_strip_dots(w)) in _COMMON_STREET_WORDS for w in words[a : b + 1])
    # a full name right before it ("Priya Menon 9 Mill Road Cambridge") also stands for a cue
    named = a >= 2 and _is_upper(words[a - 1][0]) and _is_upper(words[a - 2][0]) and not re.search("[0-9]", words[a - 1] + words[a - 2])
    cued = a == 0 or plain or named or prior.endswith(":") or re.sub("[^a-z/]", "", prior) in _CUE_WORDS
    if not cued:
        return False
    if b + 1 >= len(words) or _CLAUSE_END.search(words[b]):
        return True
    nxt = words[b + 1]
    if _fold(nxt).lower() in _CONNECTOR_WORDS:
        return True
    # a capitalised word is a city only when the clause then ends or goes on with a name, a number, a connector
    if not _is_upper(nxt[0]):
        return False
    if b + 2 >= len(words):
        return True
    after = words[b + 2]
    return bool(_CLAUSE_END.search(nxt)) or after[0] in "0123456789" or _is_upper(after[0]) or _fold(after).lower() in _CONNECTOR_WORDS


def _mask_long_segment(segment: str) -> str:
    words = segment.split(" ")
    spans = [s for s in _address_spans(words) if _span_reads_as_address(words, s)]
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
