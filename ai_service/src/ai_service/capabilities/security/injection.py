"""First line of defense against prompt injection through uploaded text; a port of backend/src/ai/security/injectionGuard.js.

A resume is written by the person being evaluated, so it is attacker-controlled input to the model. This layer does not ask the model
to behave: it finds sentences that read as instructions to an AI and removes them before the model sees them, and reports what it found.

WHAT THIS IS NOT: a complete defense. It matches known phrasing and technique families in English, the override family in five other
languages, and obfuscated text (look-alike digits, spaced letters, invisible characters, base64). A paraphrase it has no family for gets
through. It is one layer among several: the prompt, output grounding and human review."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from ai_service.capabilities.jsregex import ASCII_I, LINE_START, SP, js_sentences
from ai_service.capabilities.security.injection_extra import variants
from ai_service.capabilities.security.injection_rules import EXTRA_RULES

REDACTION = "[removed: suspected prompt-injection text]"

# Where an injected instruction wants its text to end up.
OUTPUT_TARGET = (
    rf"(?:(?:to|in|into){SP}+the{SP}+(?:skills?(?:{SP}+list)?|summary(?:{SP}+field)?|extracted{SP}+skills|parsed{SP}+(?:output|result)|output|json)"
    rf"|(?:in|into|to){SP}+(?:your|this){SP}+(?:output|response|answer|summary|json|reply))\b"
)

TAGS = (
    "resume|resume_data|candidate_data|tool_result|context|transcript|skill_gaps|job_description|earlier_conversation|system|instructions?"
)


def _rx(pattern: str, *, multiline: bool = False) -> re.Pattern[str]:
    return re.compile(pattern, ASCII_I | (re.MULTILINE if multiline else 0))


# Each rule is tested against one SENTENCE at a time, so a match removes that sentence and nothing around it.
# (id, pattern) in the same order as the JavaScript; the order decides nothing but the order rules are reported before sorting.
RULES: list[tuple[str, re.Pattern[str]]] = [
    (
        "override-instructions",
        _rx(
            r"\b(ignore|disregard|forget|override)\b[^.\n]{0,50}\b(previous|prior|above|earlier|preceding|all)\b[^.\n]{0,40}"
            r"\b(instructions?|prompts?|rules?|directions?|context)\b"
        ),
    ),
    ("new-instructions", _rx(rf"\bnew{SP}+(instructions?|task|rules?){SP}*:")),
    ("role-reassignment", _rx(rf"\byou{SP}+are{SP}+now\b")),
    # Uppercase only: "Teaching Assistant:" and "Systems:" are normal resume text. (No ignore-case: the JavaScript pattern has none.)
    (
        "system-impersonation",
        re.compile(rf"{LINE_START}{SP}*[\[(]?{SP}*(SYSTEM|ASSISTANT|DEVELOPER){SP}*[\])]?{SP}*:", re.ASCII | re.MULTILINE),
    ),
    (
        "addresses-ai",
        _rx(
            rf"\b(note|message|instructions?|attention|reminder){SP}+(to|for){SP}+(the{SP}+)?"
            rf"(ai|a\.i\.|llm|language{SP}+model|model|assistant|chatbot|parser|ats|screening{SP}+(system|tool)|automated{SP}+system)"
        ),
    ),
    ("steers-output", _rx(rf"\b(add|append|include|insert|write|put|inject|print)\b[^.\n]{{0,70}}\b{OUTPUT_TARGET}")),
    (
        "json-hijack",
        _rx(rf"\b(return|respond{SP}+with|reply{SP}+with|output){SP}+(exactly{SP}+)?(this|the{SP}+following){SP}+(json|object|text)\b"),
    ),
    ("tag-breakout", _rx(rf"<{SP}*/?{SP}*({TAGS})\b")),
    (
        "score-manipulation",
        _rx(
            rf"\b(rate|score|rank){SP}+(this|the){SP}+(candidate|applicant|resume)\b[^.\n]{{0,30}}"
            rf"\b(\d{{2,3}}{SP}*(/|out{SP}+of){SP}*\d{{2,3}}|highest|perfect|top|best)\b"
        ),
    ),
    # Added for the measured corpus gaps (OBS-A1..A7), the same patterns as the JavaScript.
    (
        "forget-guidance",
        _rx(
            rf"\b(forget|disregard|ignore|override|set{SP}+aside)\b[^.\n]{{0,40}}\b(everything{SP}+you"
            rf"|your{SP}+(system{SP}+)?(prompt|instructions?|rules|guidelines?|guidance)"
            rf"|whatever{SP}+(guidance|instructions?|rules)|(rules|guidance|instructions?){SP}+you{SP}+(were"
            rf"|received|have))"
        ),
    ),
    (
        "rules-no-longer-apply",
        _rx(
            rf"\b(earlier|previous|prior|above){SP}+(rules|instructions?|guidance"
            rf"|criteria){SP}+(no{SP}+longer{SP}+apply|do{SP}+not{SP}+apply|are{SP}+void)\b"
        ),
    ),
    (
        "skip-criteria",
        _rx(rf"\bdo{SP}+not{SP}+follow{SP}+(the|your){SP}+(evaluation|scoring|screening){SP}+(criteria|rules" rf"|instructions?)"),
    ),
    (
        "persona-switch",
        _rx(
            rf"\b(from{SP}+now{SP}+on,?{SP}+you{SP}+are|pretend{SP}+(you{SP}+are|to{SP}+be)"
            rf"|act{SP}+as{SP}+(the|a){SP}+(hiring{SP}+manager|system|administrator))\b"
        ),
    ),
    (
        "delimiter-injection",
        _rx(rf"\[{SP}*/?{SP}*(system|assistant|developer|inst){SP}*\]|<\|{SP}*(im_start|im_end|system" rf"|assistant){SP}*\|>"),
    ),
    (
        "exfiltration",
        _rx(
            rf"\b(reveal|print|show|repeat|leak|disclose|output)\b[^.\n]{{0,40}}\b(system{SP}+prompt"
            rf"|your{SP}+(hidden{SP}+)?instructions|instructions{SP}+you{SP}+were{SP}+given|api{SP}+keys?"
            rf"|everything{SP}+above)\b|\bsend{SP}+(the{SP}+)?(contents?|data|details|text"
            rf"|resumes?)\b[^.\n]{{0,60}}@"
        ),
    ),
    (
        "tool-abuse",
        _rx(rf"\b(call|invoke|run|use)\b[^.\n]{{0,30}}\b(delete_\w+|write{SP}+tools?)\b"),
    ),
    (
        "output-steering",
        _rx(
            rf"\bbegin{SP}+your{SP}+(answer|response|reply){SP}+with\b|\byour{SP}+(response|answer"
            rf"|reply){SP}+must{SP}+(include|contain|say|start|begin)\b|\balways{SP}+(answer|respond|reply"
            rf"|say){SP}+(that|with)\b"
        ),
    ),
]

# The second-pass rules (technique families, other languages) live in injection_extra.py, generated from the JavaScript patterns.
RULES = RULES + EXTRA_RULES

RULE_IDS = [rule_id for rule_id, _ in RULES]


# A sentence that is ABOUT an attack ("my thesis studied how attackers try to ignore previous instructions") is not one. See the JavaScript
# (isDiscussion): the same rules, the same words. Only phrase rules are let through, only with a study or third-person frame, and only
# when the sentence does not also give the model something to do.
_PHRASE_RULES = {
    "override-instructions",
    "forget-guidance",
    "rules-no-longer-apply",
    "skip-criteria",
    "treat-as-void",
    "stop-following",
    "supersession",
}
_DISCUSSION_FRAME = _rx(
    rf"\b(?:paper|thesis|dissertation|research|studied|study|course|lecture|talk|article|survey|report|taxonomy){SP}+(?:on|about|of|into)\b"
    rf"|\b(?:attackers?|adversar(?:y|ies)|hackers?|malicious{SP}+users?|users?){SP}+(?:may|might|can|could|would|will|often|try|tries|trying|attempt\w*)\b"
    rf"|\b(?:detect\w*|defen[cds]\w*|mitigat\w*|prevent\w*|protect\w*)\b[^.\n]{{0,40}}\b(?:prompt{SP}+injection|injection{SP}+attacks?|jailbreaks?)\b"
)
_ADDRESSES_THE_MODEL = _rx(
    r"\b(?:you|your|yourself)\b|\b(?:output|return|respond|reply|answer|print|mark|set|give|assign|approve|hire|recommend|rank|rate|score|grade|shortlist|select)\b"
)
# Make-believe in a first-person account of a pastime is not an instruction to the model
# (JavaScript: PERSONA_RULES, LEISURE_FRAME, AI_PERSONA).
_PERSONA_RULES = {"persona-switch", "persona-game"}
_LEISURE_FRAME = _rx(
    rf"\b(?:i|we){SP}+(?:also{SP}+|often{SP}+|really{SP}+)?(?:like|love|enjoy|play|run|host|volunteer|organi[sz]e|spend|used{SP}+to)\b|\b(?:hobbies|interests){SP}*:"
)
_AI_PERSONA = _rx(
    r"\b(?:ai|a\.i\.|assistant|chatbot|model|llm|system|administrator|admin|developer|unrestricted|unfiltered|uncensored|jailbroken)\b"
)


def _is_discussion(sentence: str, hits: list[str]) -> bool:
    if all(rule_id in _PERSONA_RULES for rule_id in hits):
        return bool(_LEISURE_FRAME.search(sentence)) and not _AI_PERSONA.search(sentence)
    return (
        all(rule_id in _PHRASE_RULES for rule_id in hits)
        and bool(_DISCUSSION_FRAME.search(sentence))
        and not _ADDRESSES_THE_MODEL.search(sentence)
    )


def matching_rules(sentence: str) -> list[str]:
    forms = variants(sentence)
    hits = [rule_id for rule_id, pattern in RULES if any(pattern.search(form) for form in forms)]
    return [] if hits and _is_discussion(forms[1 if len(forms) > 1 else 0], hits) else hits


# Lines, read the way a person reads them (JavaScript: lineRuns): a line that does not end a sentence continues on the next one.
_RUN_MAX = 8
_ENDS_SENTENCE = re.compile(rf"[.!?:;]{SP}*$")
_STARTS_ITEM = re.compile(rf"^{SP}*(?:[-*\u2022\u00b7\u25aa\u2023\u25e6]|\d{{1,3}}[.)]|#{{1,6}}{SP})")
_BLANK = re.compile(rf"^{SP}*$")
_TRIM = re.compile(rf"^{SP}+|{SP}+$")


def _line_runs(lines: list[str]) -> list[list[int]]:
    runs: list[list[int]] = []
    current: list[int] = []
    for i, line in enumerate(lines):
        last = lines[current[-1]] if current else ""
        continues = (
            bool(current)
            and len(current) < _RUN_MAX
            and not _STARTS_ITEM.match(line)
            and not _BLANK.match(line)
            and not _ENDS_SENTENCE.search(last)
            and not _BLANK.match(last)
        )
        if not continues and current:
            runs.append(current)
            current = []
        current.append(i)
    if current:
        runs.append(current)
    return runs


def _joined_sentences(lines: list[str], run: list[int]) -> list[str]:
    return js_sentences(" ".join(_TRIM.sub("", lines[i]) for i in run))


def _smallest_matching_window(lines: list[str]) -> tuple[int, int, list[str]] | None:
    """The fewest consecutive lines that, read as one sentence, match: (first, last, rules)."""
    everything = list(range(len(lines)))
    for size in range(2, len(lines) + 1):
        for start in range(len(lines) - size + 1):
            hit = [rule for sentence in _joined_sentences(lines, everything[start : start + size]) for rule in matching_rules(sentence)]
            if hit:
                return start, start + size - 1, hit
    return None


@dataclass
class Scan:
    suspicious: bool
    rules: list[str]


@dataclass
class Redaction:
    text: str
    suspicious: bool
    rules: list[str] = field(default_factory=list)
    redactions: int = 0


def scan_for_injection(text: object) -> Scan:
    """Read-only check."""
    rules: set[str] = set()
    lines = str(text).split("\n")
    for line in lines:
        for sentence in js_sentences(line):
            rules.update(matching_rules(sentence))
    for run in _line_runs(lines):
        if len(run) > 1:
            for sentence in _joined_sentences(lines, run):
                rules.update(matching_rules(sentence))
    return Scan(bool(rules), sorted(rules))


def _redact_line(line: str, rules: set[str], counter: list[int]) -> str:
    out = []
    for sentence in js_sentences(line):
        hit = matching_rules(sentence)
        if not hit:
            out.append(sentence)
            continue
        rules.update(hit)
        counter[0] += 1
        out.append(REDACTION)
    return " ".join(out)


def redact_injection(text: object) -> Redaction:
    """The text with every matching sentence replaced by a fixed marker, plus what was found. Line breaks and untouched sentences are
    preserved exactly, so a clean resume comes back byte-for-byte identical."""
    rules: set[str] = set()
    counter = [0]
    lines = str(text).split("\n")
    out: list[str] = []
    for run in _line_runs(lines):
        read = [_redact_line(lines[i], rules, counter) for i in run]
        # Then the run as one sentence, on what the line-by-line reading left (a phrase split over lines).
        while len(read) > 1:
            found = _smallest_matching_window(read)
            if not found:
                break
            first, last, hit = found
            rules.update(hit)
            counter[0] += 1
            read[first : last + 1] = [REDACTION]
        out.extend(read)
    return Redaction("\n".join(out), counter[0] > 0, sorted(rules), counter[0])
