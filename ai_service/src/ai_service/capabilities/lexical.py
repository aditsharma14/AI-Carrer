"""Lexical retrieval: tokenizer and Okapi BM25. Port of backend/src/ai/rag/lexical.js."""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

_STOPWORDS_TEXT = (
    "a an and are as at be but by for from has have in into is it its of on or our that the their this to was were "
    "will with you your we they he she not no can able job role work working experience years year team strong good "
    "using use used"
)
STOPWORDS = frozenset(_STOPWORDS_TEXT.split())

# Keeps skill-shaped tokens whole: node.js, c++, c#, ci/cd, k8s. ASCII classes, as in the JavaScript.
TOKEN = re.compile(r"[a-z0-9][a-z0-9+#]*(?:[./][a-z0-9+#]+)*[+#]*")
_SINGLE_LETTER = re.compile(r"^[a-z]$")
K1 = 1.2
B = 0.75


def tokenize(text: str | None) -> list[str]:
    out: list[str] = []
    for match in TOKEN.finditer((text or "").lower()):
        token = match.group(0)
        if len(token) < 2 and not _SINGLE_LETTER.match(token):
            continue
        if token in STOPWORDS:
            continue
        out.append(token)
    return out


def term_spans(text: str | None, query_terms: Iterable[str], max_spans: int = 5) -> list[dict[str, int]]:
    """Where the query's terms occur, as [start, end) offsets. Offsets are UTF-16 code units, as in JavaScript."""
    terms = set(query_terms)
    spans: list[dict[str, int]] = []
    lower = (text or "").lower()
    for match in TOKEN.finditer(lower):
        if match.group(0) in terms:
            spans.append({"start": _utf16_len(lower[: match.start()]), "end": _utf16_len(lower[: match.end()])})
            if len(spans) >= max_spans:
                break
    return spans


def _utf16_len(s: str) -> int:
    return len(s) + sum(1 for ch in s if ord(ch) > 0xFFFF)


@dataclass(frozen=True)
class Doc:
    id: str
    text: str


def bm25_rank(query: str, docs: Sequence[Doc]) -> list[tuple[str, float]]:
    """BM25 over `docs` for `query`: (id, score) for positive scores, best first, ties broken by id. IDF comes from these docs."""
    query_terms = list(dict.fromkeys(tokenize(query)))
    if not query_terms or not docs:
        return []

    tokenized = [(doc.id, tokenize(doc.text)) for doc in docs]
    total_length = 0
    for _, tokens in tokenized:
        total_length += len(tokens)
    avg_length = total_length / len(tokenized) or 1.0

    doc_freq: Counter[str] = Counter()
    for _, tokens in tokenized:
        doc_freq.update(set(tokens))
    n = len(tokenized)

    scored: list[tuple[str, float]] = []
    for doc_id, tokens in tokenized:
        counts = Counter(tokens)
        score = 0.0
        for term in query_terms:
            tf = counts.get(term)
            if not tf:
                continue
            df = doc_freq[term]
            idf = math.log(1 + (n - df + 0.5) / (df + 0.5))
            score += (idf * (tf * (K1 + 1))) / (tf + K1 * (1 - B + (B * len(tokens)) / avg_length))
        if score > 0:
            scored.append((doc_id, score))
    scored.sort(key=lambda item: (-item[1], item[0]))
    return scored


def coverage(query_terms: Iterable[str], text: str | None) -> float:
    """Share of the distinct query terms present in `text`, 0..1."""
    terms = list(dict.fromkeys(query_terms))
    if not terms:
        return 0.0
    present = set(tokenize(text))
    return sum(1 for t in terms if t in present) / len(terms)
