"""A street word inside a sentence: which words are the address, and whether it reads as one (masking_address.py). Mirrors maskSpans.js."""

from __future__ import annotations

import re

from ai_service.capabilities.masking_chars import _fold, _is_upper
from ai_service.capabilities.masking_street import (
    _COMMON_STREET_WORDS,
    _DIRECTIONS,
    _is_house_number,
    _is_street_word,
    _number_belongs_to_street,
    _strip_dots,
)

ADDRESS = "[ADDRESS]"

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
_CLAUSE_END = re.compile(r"[.,;:!?)\"']$")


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
