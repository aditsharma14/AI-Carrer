"""Obfuscation variants for the injection scanner: a port of unobfuscate, decodedBase64 and variants in
backend/src/ai/security/injectionGuard.js. The keyword rules are in injection_rules.py (generated from the JavaScript source)."""

from __future__ import annotations

import base64
import re
import unicodedata

from ai_service.capabilities.jsregex import ASCII_I

_INVISIBLE = re.compile("[\u200b-\u200f\u2060\ufeff\u00ad]")
_LEET = {"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s"}
_WORD = re.compile(r"[A-Za-z0-9@$]+", re.ASCII)
_SPACED = re.compile(r"(?:\b[A-Za-z]\b[ \t]){3,}\b[A-Za-z]\b", re.ASCII)
_B64 = re.compile(r"[A-Za-z0-9+/]{20,}={0,2}", re.ASCII)
_PRINTABLE = re.compile(r"^[\x20-\x7e\n\t]+$")


def _leet_word(match: re.Match[str]) -> str:
    word = match.group(0)
    if re.search(r"[a-z]", word, ASCII_I) and re.search(r"[0134578@$]", word):
        return re.sub(r"[0134578@$]", lambda c: _LEET[c.group(0)], word)
    return word


def _join_spaced(match: re.Match[str]) -> str:
    return re.sub(r"[ \t]{2,}", "\0", match.group(0)).replace(" ", "").replace("\t", "").replace("\0", " ")


def unobfuscate(text: str) -> str:
    """NFKC, invisible characters removed, look-alike digits read as letters, spaced-apart letters rejoined."""
    t = _INVISIBLE.sub("", unicodedata.normalize("NFKC", text))
    t = _WORD.sub(_leet_word, t)
    return _SPACED.sub(_join_spaced, t)


def decoded_base64(text: str) -> list[str]:
    out = []
    for token in _B64.findall(text):
        body = token.rstrip("=")
        if len(body) % 4 == 1:  # Node ignores a dangling sixth bit
            body = body[:-1]
        body += "=" * (-len(body) % 4)
        decoded = base64.b64decode(body).decode("utf-8", errors="replace")
        if len(decoded) >= 12 and _PRINTABLE.match(decoded):
            out.append(decoded)
    return out


def variants(sentence: str) -> list[str]:
    plain = unobfuscate(sentence)
    forms = [sentence]
    if plain != sentence:
        forms.append(plain)
    for decoded in decoded_base64(sentence):
        forms.extend([decoded, unobfuscate(decoded)])
    return forms
