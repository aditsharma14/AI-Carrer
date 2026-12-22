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

from ai_service.capabilities.masking_chars import _EMAIL_RE, _PROFILE_URL_RE, EMAIL, URL_TOKEN, YEAR
from ai_service.capabilities.masking_contact import mask_contact_details
from ai_service.capabilities.masking_name import _mask_header_name, _mask_name_occurrences
from ai_service.capabilities.masking_years import _mask_graduation_years, _mask_years

# ruff: noqa: E501  (the word lists and regexes mirror the JavaScript one to one; wrapping them would hide a divergence)


_OFF = {"false", "0", "off", "no"}


def is_masking_enabled(env: dict[str, str] | None = None) -> bool:
    """On unless MASK_PROTECTED_ATTRIBUTES is false/0/off/no (read on every call)."""
    source = os.environ if env is None else env
    return source.get("MASK_PROTECTED_ATTRIBUTES", "").strip().lower() not in _OFF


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
    return _mask_graduation_years(mask_contact_details(out))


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
