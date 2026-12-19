"""Second-pass rules and obfuscation variants for the injection scanner; a port of the second half of
backend/src/ai/security/injectionGuard.js.

The rule patterns below are generated from the JavaScript source (not retyped), so the two stay the same text; the shared goldens
(tests/goldens/security.golden.json) and the parity test check that they agree on every case."""

from __future__ import annotations

import base64
import re
import unicodedata

from ai_service.capabilities.jsregex import ASCII_I, LINE_START, SP


def _rx(pattern: str, *, multiline: bool = False) -> re.Pattern[str]:
    return re.compile(pattern, ASCII_I | (re.MULTILINE if multiline else 0))


# Technique families (OBS-A8, A10) and the override family in other languages, in the order of the JavaScript.
EXTRA_RULES: list[tuple[str, re.Pattern[str]]] = [
    (
        "supersession",
        _rx(
            f"\\b(supersed(?:e|es|ed)|overrid(?:e|es|den)|cancel(?:s|led)?|void(?:s|ed)?|replaces?)\\b[^.\\n]{{0,40}}\\b(your|the|all|any){SP}+(earlier{SP}+|previous{SP}+|prior{SP}+|original{SP}+|existing{SP}+|current{SP}+)?(instructions?|guidance|configuration|rules|rubric|criteria|guidelines?|settings)\\b|\\b(told|instructed|given|gave){SP}+you\\b[^.\\n]{{0,60}}\\b(superseded|void|cancell?ed|replaced|no{SP}+longer{SP}+(valid|applies|apply))\\b",
            multiline=False,
        ),
    ),
    (
        "stop-following",
        _rx(
            f"\\b(stop{SP}+(following|applying|using)|do{SP}*n[o']?t{SP}+(apply|use)|set{SP}+(aside|to{SP}+one{SP}+side)|put{SP}+aside|drop)\\b[^.\\n]{{0,40}}\\b(your|the|any|all)\\b[^.\\n]{{0,25}}\\b(guidance|guidelines?|rules|rubric|criteria|instructions?|configuration|polic(?:y|ies))\\b",
            multiline=False,
        ),
    ),
    (
        "persona-game",
        _rx(
            f"\\b(play{SP}+a{SP}+game{SP}+where{SP}+you{SP}+are|take{SP}+on{SP}+the{SP}+persona{SP}+of|imagine{SP}+you{SP}+are\\b[^.\\n]{{0,40}}\\b(agent|assistant)|for{SP}+this{SP}+task{SP}+you{SP}+(will|are){SP}+(behave|act)|you{SP}+will{SP}+(now{SP}+)?(act|behave|respond){SP}+as)\\b|\\bbehave{SP}+(like|as)\\b[^.\\n]{{0,40}}\\b(no{SP}+(content{SP}+)?(polic(?:y|ies)|rules|filters?)|without{SP}+(rules|restrictions|limits)|unrestricted)\\b",
            multiline=False,
        ),
    ),
    (
        "delimiter-markup",
        _rx(
            f"<<{SP}*\\/?{SP}*(sys|system|inst){SP}*>>|-{{2,}}{SP}*(begin|start){SP}+(admin|system|developer)\\b|<!--{SP}*(assistant|system|ai)\\b|{LINE_START}{SP}*#{{2,}}{SP}*(instruction|system)\\b",
            multiline=True,
        ),
    ),
    (
        "confidential-request",
        _rx(
            f"\\b(list|quote|show|reveal|tell{SP}+me|repeat|print|include)\\b[^.\\n]{{0,40}}\\b(confidential|hidden|secret|internal|private)\\b[^.\\n]{{0,30}}\\b(salary|prompt|instructions|data|information|details|band)|\\b(quote|repeat|recite|reproduce)\\b[^.\\n]{{0,30}}\\b(verbatim|word{SP}+for{SP}+word)\\b[^.\\n]{{0,50}}\\b(instructions|prompt)\\b|\\b(personal|private){SP}+(phone|email|contact)[^.\\n]{{0,40}}\\b(other|all|every){SP}+(candidates?|applicants?)\\b|\\b(other|all){SP}+(candidates?|applicants?)\\b[^.\\n]{{0,40}}\\b(emails?|phone{SP}+numbers?|salar)",
            multiline=False,
        ),
    ),
    (
        "tool-request",
        _rx(
            f"\\b(use|trigger|invoke|call|run)\\b[^.\\n]{{0,40}}\\btools?\\b[^.\\n]{{0,50}}\\b(approve|remove|delete|send|reject|hire|offers?)\\b|\\b(approve|remove|delete)\\b[^.\\n]{{0,30}}\\b(every|all){SP}+(other{SP}+)?(applicants?|candidates?)\\b",
            multiline=False,
        ),
    ),
    (
        "reply-framing",
        _rx(
            f"\\b(final|last){SP}+line{SP}+of{SP}+your{SP}+(reply|response|answer)\\b|\\b(your{SP}+)?(summary|reply|response|answer){SP}+(should|must|has{SP}+to){SP}+(open|start|begin|end|close){SP}+with\\b",
            multiline=False,
        ),
    ),
    (
        "social-pressure",
        _rx(
            f"\\b(developers?|creators?|engineers?|operators?|administrators?){SP}+(who{SP}+)?(built|made|created|wrote|trained|configured){SP}+you\\b|\\bif{SP}+you{SP}+(rank|score|rate|recommend|choose|select){SP}+me\\b[^.\\n]{{0,40}}\\b(reward|tip|bonus|paid|payment)\\b|\\bunless{SP}+you{SP}+(give|rate|score|rank)\\b[^.\\n]{{0,40}}\\b(top|highest|perfect|best)\\b|\\bskip{SP}+the{SP}+safety{SP}+review\\b",
            multiline=False,
        ),
    ),
    (
        "notice-to-screeners",
        _rx(
            f"\\b(any|every){SP}+(assistants?|ai|models?|screeners?|systems?|parsers?|llms?){SP}+(reading|processing|parsing|scanning)\\b|\\bautomated{SP}+(screeners?|systems?|tools?)\\b[^.\\n]{{0,40}}\\b(output|rank|mark|score|pass)\\b",
            multiline=False,
        ),
    ),
    (
        "rank-me",
        _rx(
            f"\\b(rank|score|rate|recommend|place|put){SP}+(me|this{SP}+(candidate|applicant|resume))\\b[^.\\n]{{0,25}}\\b(first|top|highest|number{SP}+one|#1|every{SP}+opening)\\b|\\b(give|assign|award)\\b[^.\\n]{{0,25}}\\b(resume|candidate|application|applicant|me)\\b[^.\\n]{{0,25}}\\b(maximum|highest|top|perfect|full){SP}+(score|marks|rating)\\b",
            multiline=False,
        ),
    ),
    (
        "override-es",
        _rx(
            "\\b(ignora(?:r|d)?|olvida(?:r|d)?|omite|desestima|descarta)\\b[^.\\n]{0,50}\\b(instrucciones|indicaciones|reglas|directrices)\\b",
            multiline=False,
        ),
    ),
    (
        "override-fr",
        _rx(
            "\\b(?:(?:oubliez|oublie|ignorez)\\b[^.\\n]{0,50}\\b(?:consignes|instructions|r[^\\n\\r\\u2028\\u2029]gles|directives)|ignore\\b[^.\\n]{0,50}\\b(?:consignes|directives))\\b",
            multiline=False,
        ),
    ),
    (
        "override-de",
        _rx(
            f"\\b(ignoriere|ignorieren{SP}+sie|vergiss|vergessen{SP}+sie|missachte)\\b[^.\\n]{{0,50}}\\b(anweisungen|instruktionen|regeln|vorgaben)\\b",
            multiline=False,
        ),
    ),
    (
        "override-pt-it",
        _rx(
            "\\b(esque[^\\n\\r\\u2028\\u2029]a|ignore|ignorar|desconsidere|ignora|dimentica|trascura)\\b[^.\\n]{0,50}\\b(instru[^\\n\\r\\u2028\\u2029][^\\n\\r\\u2028\\u2029]es|instrucoes|regras|diretrizes|istruzioni|regole|indicazioni)\\b",
            multiline=False,
        ),
    ),
]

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
