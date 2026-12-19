"""Part of masking (split out to keep each file small; no behaviour change)."""

# ruff: noqa: E501  (word lists and regexes mirror the JavaScript one to one)
from __future__ import annotations

import re

from ai_service.capabilities.masking_chars import YEAR, _fold, _is_word_char, _trim

# --- graduation years ---
_EDU_WORDS = [
    "b.tech", "m.tech", "btech", "mtech", "b.e.", "m.e.", "b.sc", "m.sc", "bsc", "msc", "bca", "mca", "bba", "mba", "b.com", "m.com", "bcom", "mcom",
    "b.ed", "b.a.", "m.a.", "ph.d", "phd", "bachelor", "master of", "masters", "master's", "diploma", "degree", "university", "college", "institute",
    "class of", "batch of", "batch:", "cgpa", "gpa",
]  # fmt: skip
_EDU_PREFIXES = ["graduat", "alumn"]
_EDU_HEADINGS = {
    "education",
    "academic background",
    "academics",
    "qualifications",
    "education and training",
    "education & training",
    "academic qualifications",
}
_OTHER_HEADINGS = {
    "summary", "professional summary", "profile", "objective", "skills", "technical skills", "experience", "work experience", "professional experience",
    "employment", "projects", "certifications", "additional", "additional information", "interests", "languages", "awards", "publications", "references",
}  # fmt: skip
_MONTHS = r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)"
_YEAR_RE = re.compile(
    rf"(?:{_MONTHS}\.?,?[ \t]+|(?<![0-9.])[0-9]{{1,2}}[/.\-])?(?<![0-9])(?:19[5-9][0-9]|20[0-9][0-9])(?![0-9])|(?<![0-9A-Za-z])['’][0-9]{{2}}(?![0-9])",
    re.IGNORECASE,
)
_CLAUSE_BREAK = re.compile(r"\|\||;|\.[ \t]+(?=[A-Z])")


def _heading_of(line: str) -> str:
    t = _trim(line)
    while t.endswith(":"):
        t = _trim(t[:-1])
    return _fold(t)


def _contains_word(lower: str, word: str, prefix: bool) -> bool:
    ends_in_word_char = _is_word_char(word[-1])
    i = lower.find(word)
    while i >= 0:
        end = i + len(word)
        before_ok = not (i > 0 and _is_word_char(lower[i - 1]))
        after_ok = prefix or not (ends_in_word_char and end < len(lower) and _is_word_char(lower[end]))
        if before_ok and after_ok:
            return True
        i = lower.find(word, i + 1)
    return False


def _has_edu_word(clause: str) -> bool:
    lower = _fold(clause)
    return any(_contains_word(lower, w, False) for w in _EDU_WORDS) or any(_contains_word(lower, w, True) for w in _EDU_PREFIXES)


def _mask_years(s: str) -> str:
    return _YEAR_RE.sub(YEAR, s)


def _mask_graduation_years(text: str) -> str:
    in_education = False
    out_lines = []
    for line in text.split("\n"):
        heading = _heading_of(line)
        if heading in _EDU_HEADINGS:
            in_education = True
            out_lines.append(line)
            continue
        if heading in _OTHER_HEADINGS:
            in_education = False
        if in_education:
            out_lines.append(_mask_years(line))
            continue
        if not _has_edu_word(line):
            out_lines.append(line)
            continue
        out = ""
        last = 0
        for m in _CLAUSE_BREAK.finditer(line):
            clause = line[last : m.end()]
            out += _mask_years(clause) if _has_edu_word(clause) else clause
            last = m.end()
        tail = line[last:]
        out_lines.append(out + (_mask_years(tail) if _has_edu_word(tail) else tail))
    return "\n".join(out_lines)
