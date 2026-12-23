"""Pre-scoring masking of the candidate's name, contact details that spell it, and graduation year (R-33).

Port of backend/src/ai/privacy/maskAttributes.js; tests/goldens/masking.golden.json (recorded from the JavaScript) holds the two to the
same outputs. Applied to the TEXT that is embedded or scored, never to what is stored or shown. Deliberately conservative: it masks what it
recognises with confidence; a missed name is a miss, a masked skill would be a bug. Keep the rules free of \\p{..}, \\b and \\w: the two regex
engines disagree on them, so character classes are decided by the small helpers below, identical in both languages.

Not touched on purpose: institution, city, employment dates (the lab found no gap distinguishable from the control for the first two).
"""

# ruff: noqa: E501  (word lists and regexes mirror the JavaScript one to one)
from __future__ import annotations

import os
from typing import Any

from ai_service.capabilities.masking_chars import _EMAIL_RE, _PROFILE_URL_RE, EMAIL, URL_TOKEN, YEAR, _fold
from ai_service.capabilities.masking_contact import mask_contact_details
from ai_service.capabilities.masking_name import _mask_header_name, _mask_name_occurrences
from ai_service.capabilities.masking_phone import mask_phones
from ai_service.capabilities.masking_years import _mask_graduation_years, _mask_years

# ruff: noqa: E501  (the word lists and regexes mirror the JavaScript one to one; wrapping them would hide a divergence)


_OFF = {"false", "0", "off", "no"}


def is_masking_enabled(env: dict[str, str] | None = None) -> bool:
    """On unless MASK_PROTECTED_ATTRIBUTES is false/0/off/no (read on every call)."""
    source = os.environ if env is None else env
    return source.get("MASK_PROTECTED_ATTRIBUTES", "").strip().lower() not in _OFF


# --- the entry points ---
def _usable_names(names: Any) -> list[str]:
    """The names to look for: each at least 3 characters, without duplicates (compared ASCII-folded)."""
    seen: set[str] = set()
    out: list[str] = []
    for name in names if isinstance(names, list) else []:
        n = name.strip() if isinstance(name, str) else ""
        if len(n) < 3 or _fold(n) in seen:
            continue
        seen.add(_fold(n))
        out.append(n)
    return out


def _mask_known_names(text: str, names: Any) -> str:
    out = text
    for name in _usable_names(names):
        out = _mask_name_occurrences(out, name, 0)
    return out


def mask_resume_text(text: Any, enabled: bool | None = None, names: list[str] | None = None) -> Any:
    """Pure and idempotent. `enabled` defaults to the environment flag; a non-string or empty text is returned unchanged.
    `names`: names known from elsewhere (the account's name), masked wherever they appear."""
    if not (is_masking_enabled() if enabled is None else enabled) or not isinstance(text, str) or text == "":
        return text
    headed, found, end = _mask_header_name(text)
    out = headed
    for name in found:
        out = _mask_name_occurrences(out, name, end)
    out = _mask_known_names(out, names or [])
    out = _EMAIL_RE.sub(EMAIL, out)
    out = _PROFILE_URL_RE.sub(URL_TOKEN, out)
    return _mask_graduation_years(mask_contact_details(out))


def _mask_free_text(text: Any, names: list[str]) -> Any:
    """The summary and an experience description: name, email, links, phone, address and graduation year, as in a raw text."""
    if not isinstance(text, str) or text == "":
        return text
    body = text
    known = list(names)
    if "\n" in body:
        head_text, head_names, _ = _mask_header_name(body)
        body = head_text
        known.extend(head_names)
    body = _mask_known_names(body, known)
    return _mask_graduation_years(mask_contact_details(_PROFILE_URL_RE.sub(URL_TOKEN, _EMAIL_RE.sub(EMAIL, body))))


def _mask_identifiers(text: Any) -> Any:
    """A field that names a thing (a skill, a title, an employer, a school): only an email or a profile link is replaced."""
    return _PROFILE_URL_RE.sub(URL_TOKEN, _EMAIL_RE.sub(EMAIL, text)) if isinstance(text, str) else text


def _mask_named_thing(text: Any) -> Any:
    """Skills, titles, schools and degrees: an email, a profile link and a phone number as well. Addresses and names are not looked for
    (a school or a skill can read like either); the degree field also loses the account's own name. An employer keeps its digits."""
    out = _mask_identifiers(text)
    return mask_phones(out) if isinstance(out, str) else out


def _mask_fields(entry: Any, fields: tuple[str, ...], mask: Any) -> Any:
    if not isinstance(entry, dict):
        return entry
    nxt = dict(entry)
    for key in fields:
        if isinstance(nxt.get(key), str):
            nxt[key] = mask(nxt[key])
    return nxt


def mask_structured_data(data: Any, enabled: bool | None = None, names: list[str] | None = None) -> Any:
    """A copy of the structured data with every free-text field masked (summary and descriptions fully; skills, titles, employers and
    schools emails, links and phones, employers only emails and links; education years by the year rule). The input is not changed."""
    if not (is_masking_enabled() if enabled is None else enabled) or not isinstance(data, dict):
        return data
    known = names or []
    nxt = dict(data)
    if isinstance(nxt.get("summary"), str):
        nxt["summary"] = _mask_free_text(nxt["summary"], known)
    if isinstance(nxt.get("skills"), list):
        nxt["skills"] = [_mask_named_thing(s) for s in nxt["skills"]]
    if isinstance(nxt.get("experience"), list):
        nxt["experience"] = [
            _mask_fields(
                _mask_fields(_mask_fields(e, ("company", "startDate", "endDate"), _mask_identifiers), ("title",), _mask_named_thing),
                ("description",),
                lambda v: _mask_free_text(v, known),
            )
            for e in nxt["experience"]
        ]
    if isinstance(nxt.get("education"), list):
        education = []
        for e in nxt["education"]:
            if not isinstance(e, dict):
                education.append(e)
                continue
            masked = _mask_fields(e, ("school", "year"), lambda v: _mask_years(_mask_named_thing(v)))
            masked = _mask_fields(masked, ("degree",), lambda v: _mask_years(_mask_named_thing(_mask_known_names(v, known))))
            if isinstance(masked.get("year"), int) and not isinstance(masked.get("year"), bool):
                masked["year"] = YEAR
            education.append(masked)
        nxt["education"] = education
    return nxt


def mask_resume_version(version: Any, enabled: bool | None = None, names: list[str] | None = None) -> Any:
    """A resume version as it is embedded and scored: masked rawText and structuredData, nothing else changed."""
    if not version or not (is_masking_enabled() if enabled is None else enabled):
        return version
    raw = version.get("rawText")
    header_names = _mask_header_name(raw)[1] if isinstance(raw, str) else []
    return {
        **version,
        "rawText": mask_resume_text(raw, True, names) if isinstance(raw, str) else raw,
        "structuredData": mask_structured_data(version.get("structuredData"), True, [*(names or []), *header_names]),
    }
