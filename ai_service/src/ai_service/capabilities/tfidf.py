"""TF-IDF cosine baseline. Port of tfidfScores in backend/eval/lib/baselines.js (its own tokenizer, not the BM25 one)."""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Sequence

_TOKEN = re.compile(r"[a-z0-9+#.]+")


def _tokenize(text: str) -> list[str]:
    return _TOKEN.findall(text.lower())


def tfidf_scores(job_description: str, resumes: Sequence[tuple[str, str]]) -> dict[str, float]:
    """Cosine of tf-idf vectors between the job text and each (id, text) resume; idf is over job + resumes."""
    docs = [_tokenize(job_description), *(_tokenize(text) for _, text in resumes)]
    df: Counter[str] = Counter()
    for tokens in docs:
        df.update(set(tokens))

    def idf(t: str) -> float:
        return math.log((len(docs) + 1) / (df.get(t, 0) + 1)) + 1

    def vector(tokens: list[str]) -> tuple[dict[str, float], float]:
        tf = Counter(tokens)
        v: dict[str, float] = {}
        norm = 0.0
        for t, c in tf.items():  # insertion order == first occurrence, as a JS Map
            w = (1 + math.log(c)) * idf(t)
            v[t] = w
            norm += w * w
        return v, math.sqrt(norm) or 1.0

    job_vec, job_norm = vector(docs[0])
    out: dict[str, float] = {}
    for i, (rid, _) in enumerate(resumes):
        doc_vec, doc_norm = vector(docs[i + 1])
        dot = 0.0
        for t, w in doc_vec.items():
            dot += w * job_vec.get(t, 0.0)
        out[rid] = dot / (doc_norm * job_norm)
    return out
