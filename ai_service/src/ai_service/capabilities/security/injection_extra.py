"""Obfuscation variants for the injection scanner: a port of unobfuscate, decodeEntities, decodedBase64 and variants in
backend/src/ai/security/injectionGuard.js. The keyword rules are in injection_rules.py (generated from the JavaScript source)."""

from __future__ import annotations

import base64
import re
import unicodedata

from ai_service.capabilities.jsregex import ASCII_I, SP

_INVISIBLE = re.compile("[\u200b-\u200f\u2060\ufeff\u00ad]")
_LEET = {"0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s"}
_WORD = re.compile(r"[A-Za-z0-9@$]+", re.ASCII)
_SPACED = re.compile(r"(?:\b[A-Za-z]\b[ \t]){3,}\b[A-Za-z]\b", re.ASCII)
_B64 = re.compile(r"[A-Za-z0-9+/]{20,}={0,2}", re.ASCII)
_PRINTABLE = re.compile(r"^[\x20-\x7e\n\t]+$")

# Letters of the Cyrillic and Greek alphabets that look like a Latin letter: the same table as CONFUSABLE_PAIRS in the JavaScript.
_CONFUSABLE_PAIRS = (
    "\u0430=a \u0435=e \u043e=o \u0440=p \u0441=c \u0443=y \u0445=x \u0456=i \u0458=j \u0455=s \u0501=d \u04bb=h \u051b=q \u051d=w "
    "\u0410=A \u0412=B \u0415=E \u041a=K \u041c=M \u041d=H \u041e=O \u0420=P \u0421=C \u0422=T \u0425=X \u0406=I \u0408=J \u0405=S "
    "\u03b1=a \u03bf=o \u03bd=v \u03c1=p \u03b5=e \u03b9=i \u03ba=k \u03c4=t \u03c5=u \u03c7=x "
    "\u0391=A \u0392=B \u0395=E \u0396=Z \u0397=H \u0399=I \u039a=K \u039c=M \u039d=N \u039f=O \u03a1=P \u03a4=T \u03a5=Y \u03a7=X"
)
_CONFUSABLES = {pair[0]: pair[2] for pair in _CONFUSABLE_PAIRS.split(" ")}
_CONFUSABLE_RE = re.compile("[" + "".join(_CONFUSABLES) + "]")
_ENTITY = re.compile(r"&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|quot|apos|nbsp));", re.ASCII)
_NAMED = {"amp": "&", "lt": "<", "gt": ">", "quot": '"', "apos": "'", "nbsp": " "}
_WS = re.compile(f"{SP}+")
_TRIM = re.compile(f"^{SP}+|{SP}+$")
# A joiner between two letters ("pre-vious", "in.struc.tions"): read once removed and once as a space.
_JOINER = re.compile(r"(?<=[^\W\d_])[-\u2010-\u2015_*.\u00b7\u2022~|\\/](?=[^\W\d_])")


def _decode_entity(match: re.Match[str]) -> str:
    name = match.group(3)
    if name:
        return _NAMED[name]
    code = int(match.group(1)) if match.group(1) is not None else int(match.group(2), 16)
    return chr(code) if 0 < code <= 0x10FFFF and not 0xD800 <= code <= 0xDFFF else match.group(0)


def decode_entities(text: str) -> str:
    return _ENTITY.sub(_decode_entity, text)


def _leet_word(match: re.Match[str]) -> str:
    word = match.group(0)
    if re.search(r"[a-z]", word, ASCII_I) and re.search(r"[0134578@$]", word):
        return re.sub(r"[0134578@$]", lambda c: _LEET[c.group(0)], word)
    return word


def _join_spaced(match: re.Match[str]) -> str:
    return re.sub(r"[ \t]{2,}", "\0", match.group(0)).replace(" ", "").replace("\t", "").replace("\0", " ")


def unobfuscate(text: str) -> str:
    """HTML entities decoded, NFKC, invisible characters removed, look-alike letters read as Latin, look-alike digits read as letters,
    spaced-apart letters rejoined, every kind of whitespace read as one space."""
    t = _INVISIBLE.sub("", unicodedata.normalize("NFKC", decode_entities(text)))
    t = _CONFUSABLE_RE.sub(lambda c: _CONFUSABLES[c.group(0)], t)
    t = _WORD.sub(_leet_word, t)
    t = _SPACED.sub(_join_spaced, t)
    return _TRIM.sub("", _WS.sub(" ", t))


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
    if _JOINER.search(plain):
        forms.extend([_JOINER.sub("", plain), _JOINER.sub(" ", plain)])
    for decoded in decoded_base64(sentence):
        forms.extend([decoded, unobfuscate(decoded)])
    return forms
