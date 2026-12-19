"""Part of masking (split out to keep each file small; no behaviour change)."""

# ruff: noqa: E501  (word lists and regexes mirror the JavaScript one to one)
from __future__ import annotations

import re

NAME = "[NAME]"
YEAR = "[YEAR]"
EMAIL = "[EMAIL]"
URL_TOKEN = "[URL]"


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


# --- contact details that spell a name ---
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
_PROFILE_URL_RE = re.compile(
    r"(?:https?://)?(?:www\.)?(?:linkedin\.com|github\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|gitlab\.com)/[A-Za-z0-9_\-./%]+",
    re.IGNORECASE,
)
