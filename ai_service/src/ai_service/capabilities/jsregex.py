"""Helpers that make Python regular expressions behave like the JavaScript ones the ported rules were written in.

JavaScript (without the u flag) differs from Python's str patterns in three ways that matter here: the word-boundary, word and digit
escapes are ASCII-only and /i folds only ASCII letters (so re.ASCII), the whitespace escape is the Unicode whitespace set (spelled out
as a class below), and in multiline mode the line-start anchor also follows CR, U+2028 and U+2029, not just LF."""

from __future__ import annotations

import re

# ECMAScript WhiteSpace + LineTerminator, i.e. what ``\s`` matches in JavaScript.
S = "\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff"
SP = f"[{S}]"  # one JavaScript-\s character
LINE_START = "(?:^|(?<=[\\n\\r\\u2028\\u2029]))"  # JavaScript's ^ under the m flag

ASCII_I = re.ASCII | re.IGNORECASE


def js_sentences(line: str) -> list[str]:
    """``line.split(/(?<=[.!?])\\s+/)``."""
    return re.split(f"(?<=[.!?]){SP}+", line)
