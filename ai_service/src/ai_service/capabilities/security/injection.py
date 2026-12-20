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


def matching_rules(sentence: str) -> list[str]:
    forms = variants(sentence)
    return [rule_id for rule_id, pattern in RULES if any(pattern.search(form) for form in forms)]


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
    for line in str(text).split("\n"):
        for sentence in js_sentences(line):
            rules.update(matching_rules(sentence))
    return Scan(bool(rules), sorted(rules))


def redact_injection(text: object) -> Redaction:
    """The text with every matching sentence replaced by a fixed marker, plus what was found. Line breaks and untouched sentences are
    preserved exactly, so a clean resume comes back byte-for-byte identical."""
    rules: set[str] = set()
    redactions = 0
    lines = []
    for line in str(text).split("\n"):
        out = []
        for sentence in js_sentences(line):
            hit = matching_rules(sentence)
            if not hit:
                out.append(sentence)
                continue
            rules.update(hit)
            redactions += 1
            out.append(REDACTION)
        lines.append(" ".join(out))
    return Redaction("\n".join(lines), redactions > 0, sorted(rules), redactions)
