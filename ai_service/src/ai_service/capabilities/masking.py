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


# How far down the page a name may sit and still be taken for the header (non-empty lines), and the words that rule out
# the two later-line rules. The first line keeps the original rule; these only widen it (ADR 0014, R-37). Mirrors the JS.
_LATER_WINDOW = 4
_TAIL_WINDOW = 3
_PREPARED_BY = re.compile(r"^prepared by[ \t]*:?[ \t]*", re.IGNORECASE)
_PLACE_WORDS = set(
    (
        "india usa uk uae canada australia germany france singapore netherlands ireland pune mumbai delhi bengaluru bangalore hyderabad chennai "
        "kolkata noida gurgaon gurugram ahmedabad jaipur london york francisco california texas karnataka maharashtra telangana tamil nadu "
        "kerala gujarat haryana remote hybrid onsite"
    ).split(" ")
)
_SECTION_WORDS = set(
    (
        "competencies achievements details history certifications certificates awards projects languages interests hobbies references "
        "declaration strengths responsibilities training courses publications technical professional personal core key work career "
        "employment open source contributor "
        "built led managed developed designed created implemented delivered worked wrote ran launched improved reduced increased maintained owned shipped migrated automated"
    ).split(" ")
)
_CREDENTIALS = set("phd mba cpa md cfa pmp mtech btech msc bsc mca bca dds rn pe".split(" "))


_PREAMBLE_TITLES = {
    "resume", "cv", "curriculum vitae", "profile", "contact", "contact information", "contact details",
    "personal information", "personal details", "summary",
}  # fmt: skip


def _is_preamble(line: str) -> bool:
    """A line that may sit above the name: a document title, a contact line, or a sentence (a tagline). Mirrors the JS."""
    t = _trim(line)
    folded = _fold(t[:-1] if t.endswith(":") else t).lower()
    if folded in _PREAMBLE_TITLES:
        return True
    if "@" in t or "http" in folded or "www." in folded or "linkedin" in folded or "github" in folded:
        return True
    if sum(1 for ch in t if "0" <= ch <= "9") >= 7:
        return True
    return sum(1 for w in _SPACES.split(t) if w and _is_letter(w[0]) and w[0] == w[0].lower()) >= 3


def _folded_word(token: str) -> str:
    return _fold(token[:-1] if token.endswith(".") else token)


def _has_lower(token: str) -> bool:
    return any(_is_letter(c) and c == c.lower() and c != c.upper() for c in token)


def _later_ok(tokens: list[str]) -> bool:
    return all(_folded_word(t) not in _PLACE_WORDS and _folded_word(t) not in _SECTION_WORDS for t in tokens)


def _earliest_delimiter(s: str, with_comma: bool) -> int:
    cut = len(s)
    for d in _HEADER_DELIMITERS:
        if d == "," and not with_comma:
            continue
        i = s.find(d)
        if 0 <= i < cut:
            cut = i
    return cut


def _surname_first(body: str, segment: str) -> tuple[int, list[str]] | None:
    """'Reddy, Sahil' / 'Carter, Emily J.': one surname word, a comma, a given name (and initials), nothing else."""
    if body[len(segment) : len(segment) + 1] != ",":
        return None
    tokens = [t for t in _SPACES.split(segment) if t]
    if len(tokens) != 1 or len(tokens[0]) < 2 or not _is_name_word(tokens[0]):
        return None
    rest = body[len(segment) + 1 :]
    rest_segment = _trim(rest[: _earliest_delimiter(rest, False)])
    given = [t for t in _SPACES.split(rest_segment) if t]
    if len(given) < 1 or len(given) > 3:
        return None
    first = given[0]
    if len(first) < 3 or not _has_lower(first) or not _is_name_word(first):
        return None
    if not all(_is_name_word(t) and len(_folded_word(t)) == 1 for t in given[1:]):
        return None
    if _folded_word(first) in _CREDENTIALS:
        return None
    if not _later_ok([tokens[0], *given]):
        return None
    consumed = body.index(rest_segment, len(segment) + 1) + len(rest_segment)
    joined = " ".join(given)
    return consumed, [f"{joined} {tokens[0]}", f"{tokens[0]} {joined}"]


def _name_on_line(line: str, later: bool, prepared: bool) -> tuple[str, list[str]] | None:
    """The person's name on one line (the masked line and the names), or None."""
    lead = 0
    while lead < len(line) and line[lead] in _TRIM:
        lead += 1
    body = line[lead:]
    label = ""
    labelled = (_PREPARED_BY if prepared else _NAME_LABEL).match(body)
    if prepared and not labelled:
        return None
    if labelled:
        label = labelled.group(0)
        body = body[len(label) :]
    segment = _trim(body[: _earliest_delimiter(body, True)])
    if len(segment) > 60:
        return None
    tokens = [t for t in _SPACES.split(segment) if t]
    if _looks_like_name(tokens) and (not later or label or _later_ok(tokens)):
        return f"{line[:lead]}{label}{NAME}{body[len(segment) :]}", [" ".join(tokens)]
    flipped = _surname_first(body, segment)
    if flipped:
        consumed, names = flipped
        return f"{line[:lead]}{label}{NAME}{body[consumed:]}", names
    return None


def _mask_header_name(text: str) -> tuple[str, list[str], int]:
    """(masked text, the person's name(s), offset where the masked line ends). names is empty when nothing was found."""
    lines = text.split("\n")
    non_empty = [i for i, line in enumerate(lines) if _trim(line) != ""]
    attempts: list[tuple[int, bool, bool]] = []
    preamble = True  # every line looked at so far is a title, contact line or sentence
    for k, i in enumerate(non_empty[:_LATER_WINDOW]):
        if k == 0 or preamble:
            attempts.append((i, k > 0, False))
        if not _is_preamble(lines[i]):
            preamble = False
    if _TAIL_WINDOW > 0:
        attempts += [(i, True, True) for i in non_empty[-_TAIL_WINDOW:]]
    for i, later, prepared in attempts:
        found = _name_on_line(lines[i], later, prepared)
        if found is None:
            continue
        lines[i] = found[0]
        return "\n".join(lines), found[1], len("\n".join(lines[: i + 1]))
    return text, [], 0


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
    headed, names, end = _mask_header_name(text)
    out = headed
    for name in names:
        out = _mask_name_occurrences(out, name, end)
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
