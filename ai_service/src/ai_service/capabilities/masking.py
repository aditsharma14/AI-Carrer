"""Pre-scoring masking of the candidate's name, contact details that spell it, and graduation year (R-33).

Port of backend/src/ai/privacy/maskAttributes.js; tests/goldens/masking.golden.json (recorded from the JavaScript) holds the two to the
same outputs. Applied to the TEXT that is embedded or scored, never to what is stored or shown. Deliberately conservative: it masks what it
recognises with confidence; a missed name is a miss, a masked skill would be a bug. Keep the rules free of \\p{..}, \\b and \\w: the two regex
engines disagree on them, so character classes are decided by the small helpers below, identical in both languages.

Not touched on purpose: institution, city, employment dates (the lab found no gap distinguishable from the control for the first two).
"""

# ruff: noqa: E501  (the word lists and regexes mirror the JavaScript one to one; wrapping them would hide a divergence)
from __future__ import annotations

import json
import os
import re
from pathlib import Path
from typing import Any

NAME = "[NAME]"
YEAR = "[YEAR]"
EMAIL = "[EMAIL]"
URL_TOKEN = "[URL]"

_OFF = {"false", "0", "off", "no"}


def is_masking_enabled(env: dict[str, str] | None = None) -> bool:
    """On unless MASK_PROTECTED_ATTRIBUTES is false/0/off/no (read on every call)."""
    source = os.environ if env is None else env
    return source.get("MASK_PROTECTED_ATTRIBUTES", "").strip().lower() not in _OFF


# --- character helpers: code points, ASCII-only case folding (so both languages agree) ---
def _is_upper(ch: str) -> bool:
    return ch != ch.lower() and ch == ch.upper()


def _is_letter(ch: str) -> bool:
    return ch.lower() != ch.upper()


def _is_word_char(ch: str) -> bool:
    return _is_letter(ch) or "0" <= ch <= "9" or ch == "_"


def _fold(s: str) -> str:
    return "".join(chr(ord(c) + 32) if "A" <= c <= "Z" else c for c in s)


_TRIM = " \t\r ﻿"


def _trim(s: str) -> str:
    return s.strip(_TRIM)


# --- the header name ---
_PARTICLES = {"van", "von", "de", "del", "der", "di", "da", "bin", "ibn", "al", "el", "la", "le", "du", "dos", "das", "mac"}
_SUFFIXES = {"jr", "sr", "ii", "iii", "iv"}
_NOT_A_NAME = set(
    (
        "resume cv curriculum vitae summary profile objective experience education skills contact about me portfolio "
        "engineer developer manager analyst scientist designer architect consultant administrator specialist intern lead director officer "
        "executive teacher chef cook accountant assistant associate programmer tester sdet qa devops fullstack senior junior staff principal "
        "head sous pastry mobile android data machine learning software backend frontend web ui ux ai ml business bi platform site reliability "
        "research applied test automation sales account technician coordinator supervisor trainee fresher freelance student graduate "
        "labs systems technologies solutions services inc llc ltd corp corporation company group university college institute school "
        "academy of and the for at in with"
        " ambassador representative advisor adviser clerk operator writer editor agent owner founder partner foods food payments health healthcare retail media travel insurance education logistics analytics bank finance financial consulting enterprises industries holdings partners studio studios works network networks digital cloud"
    ).split(" ")
)


def _skill_words() -> set[str]:
    taxonomy: dict[str, list[str]] = json.loads((Path(__file__).with_name("skills_taxonomy.json")).read_text(encoding="utf8"))
    words = list(taxonomy.keys())
    for aliases in taxonomy.values():
        words.extend(aliases)
    return {_fold(w) for w in words}


_SKILL_WORDS = _skill_words()
_NAME_PUNCT = {"'", "’", "-", "."}
_NAME_LABEL = re.compile(r"^(?:full name|candidate name|candidate|name)[ \t]*[:\-][ \t]*", re.IGNORECASE)
_HEADER_DELIMITERS = ["|", "•", "·", ",", "–", "—", " - ", "(", "\t"]
_SPACES = re.compile(r"[ \t]+")


def _is_name_word(token: str) -> bool:
    if len(token) == 0 or len(token) > 25:
        return False
    if not _is_upper(token[0]):
        return False
    if not all(_is_letter(c) or c in _NAME_PUNCT for c in token):
        return False
    bare = _fold(token[:-1] if token.endswith(".") else token)
    if len(bare) == 1:
        return True  # an initial: "S" or "S."
    return bare not in _NOT_A_NAME and bare not in _SKILL_WORDS


def _looks_like_name(tokens: list[str]) -> bool:
    n = len(tokens)
    if n < 2 or n > 6:
        return False
    words = 0
    for i, token in enumerate(tokens):
        lower = _fold(token[:-1] if token.endswith(".") else token)
        if 0 < i < n - 1 and lower in _PARTICLES:
            continue
        if i == n - 1 and n > 2 and lower in _SUFFIXES:
            continue
        if not _is_name_word(token):
            return False
        words += 1
    return 2 <= words <= 4


def _mask_header_name(text: str) -> tuple[str, str | None]:
    lines = text.split("\n")
    at = next((i for i, line in enumerate(lines) if _trim(line) != ""), -1)
    if at < 0:
        return text, None
    line = lines[at]
    lead = 0
    while lead < len(line) and line[lead] in _TRIM:
        lead += 1
    body = line[lead:]
    label = ""
    labelled = _NAME_LABEL.match(body)
    if labelled:
        label = labelled.group(0)
        body = body[len(label) :]
    cut = len(body)
    for d in _HEADER_DELIMITERS:
        i = body.find(d)
        if 0 <= i < cut:
            cut = i
    segment = _trim(body[:cut])
    if len(segment) > 60:
        return text, None
    tokens = [t for t in _SPACES.split(segment) if t]
    if not _looks_like_name(tokens):
        return text, None
    lines[at] = f"{line[:lead]}{label}{NAME}{body[len(segment) :]}"
    return "\n".join(lines), " ".join(tokens)


def _mask_name_occurrences(text: str, name: str, start: int) -> str:
    needle = _fold(name)
    hay = _fold(text)
    out = text[:start]
    i = start
    while True:
        j = hay.find(needle, i)
        if j < 0:
            break
        before = text[j - 1] if j > 0 else ""
        end = j + len(needle)
        after = text[end] if end < len(text) else ""
        if (before and _is_word_char(before)) or (after and _is_word_char(after)):
            out += text[i:end]
        else:
            out += text[i:j] + NAME
        i = end
    return out + text[i:]


# --- contact details that spell a name ---
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
_PROFILE_URL_RE = re.compile(
    r"(?:https?://)?(?:www\.)?(?:linkedin\.com|github\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|gitlab\.com)/[A-Za-z0-9_\-./%]+",
    re.IGNORECASE,
)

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


# --- the entry points ---
def mask_resume_text(text: Any, enabled: bool | None = None) -> Any:
    """Pure and idempotent. `enabled` defaults to the environment flag; a non-string or empty text is returned unchanged."""
    if not (is_masking_enabled() if enabled is None else enabled) or not isinstance(text, str) or text == "":
        return text
    headed, name = _mask_header_name(text)
    out = headed
    if name:
        first_break = out.find("\n")
        out = _mask_name_occurrences(out, name, len(out) if first_break < 0 else first_break)
    out = _EMAIL_RE.sub(EMAIL, out)
    out = _PROFILE_URL_RE.sub(URL_TOKEN, out)
    return _mask_graduation_years(out)


def mask_structured_data(data: Any, enabled: bool | None = None) -> Any:
    """A copy of the structured data with the years in its education entries masked; the input is not changed."""
    if (
        not (is_masking_enabled() if enabled is None else enabled)
        or not isinstance(data, dict)
        or not isinstance(data.get("education"), list)
    ):
        return data
    education = []
    for entry in data["education"]:
        if not isinstance(entry, dict):
            education.append(entry)
            continue
        nxt = dict(entry)
        for key in ("year", "degree", "school"):
            if isinstance(nxt.get(key), str):
                nxt[key] = _mask_years(nxt[key])
            elif key == "year" and isinstance(nxt.get(key), int) and not isinstance(nxt.get(key), bool):
                nxt[key] = YEAR
        education.append(nxt)
    return {**data, "education": education}


def mask_resume_version(version: Any, enabled: bool | None = None) -> Any:
    """A resume version as it is embedded and scored: masked rawText and structuredData, nothing else changed."""
    if not version or not (is_masking_enabled() if enabled is None else enabled):
        return version
    raw = version.get("rawText")
    return {
        **version,
        "rawText": mask_resume_text(raw, True) if isinstance(raw, str) else raw,
        "structuredData": mask_structured_data(version.get("structuredData"), True),
    }
