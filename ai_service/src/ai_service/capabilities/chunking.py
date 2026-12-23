"""Chunking along existing structure. Port of backend/src/ai/rag/chunking.js (offsets and lengths are UTF-16 code units)."""

from __future__ import annotations

import re
from typing import Any

from ai_service.capabilities.masking import mask_resume_version

MAX_CHUNK_CHARS = 800
_PARAGRAPH_BREAK = re.compile(r"(?:\r?\n){2,}")
_JS_WHITESPACE = "".join(
    chr(c)
    for c in (
        0x9, 0xA, 0xB, 0xC, 0xD, 0x20, 0xA0, 0x1680, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008,
        0x2009, 0x200A, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF,
    )
)  # fmt: skip


def _js_trim(s: str) -> str:
    return s.strip(_JS_WHITESPACE)


def _u16(s: str) -> list[str]:
    """Split into UTF-16 code units (a character above U+FFFF is two units), so slicing matches JavaScript."""
    raw = s.encode("utf-16-le", "surrogatepass")
    return [raw[i : i + 2].decode("utf-16-le", "surrogatepass") for i in range(0, len(raw), 2)]


def _slice(s: str, start: int, end: int | None = None) -> str:
    units = _u16(s)
    return "".join(units[start:end]).encode("utf-16-le", "surrogatepass").decode("utf-16-le", "surrogatepass")


def _length(s: str) -> int:
    return len(s) + sum(1 for ch in s if ord(ch) > 0xFFFF)


def chunk_text(text: str | None, type_: str = "text") -> list[dict[str, str]]:
    chunks: list[dict[str, str]] = []
    current = ""
    for paragraph in _PARAGRAPH_BREAK.split(text or ""):
        trimmed = _js_trim(paragraph)
        if not trimmed:
            continue
        if current and _length(current) + _length(trimmed) + 1 > MAX_CHUNK_CHARS:
            chunks.append({"type": type_, "text": current})
            current = ""
        current = f"{current}\n{trimmed}" if current else trimmed
        while _length(current) > MAX_CHUNK_CHARS * 2:
            chunks.append({"type": type_, "text": _slice(current, 0, MAX_CHUNK_CHARS)})
            current = _slice(current, MAX_CHUNK_CHARS)
    if current:
        chunks.append({"type": type_, "text": current})
    return chunks


def _truthy(v: Any) -> bool:
    return v not in (None, "", 0, False)


def _js_str(v: Any) -> str:
    """Template-literal conversion of a value: undefined and null print as their names."""
    if v is None:
        return "undefined"
    return str(v)


def chunk_resume(structured: dict[str, Any]) -> list[dict[str, str]]:
    chunks: list[dict[str, str]] = []
    if _truthy(structured.get("summary")):
        chunks.append({"type": "summary", "text": structured["summary"]})
    skills = structured.get("skills")
    if skills:
        chunks.append({"type": "skills", "text": f"Skills: {', '.join(str(s) for s in skills)}"})
    for exp in structured.get("experience") or []:
        end = exp.get("endDate")
        chunks.append(
            {
                "type": "experience",
                "text": (
                    f"{_js_str(exp.get('title'))} at {_js_str(exp.get('company'))} "
                    f"({_js_str(exp.get('startDate'))} - {end if _truthy(end) else 'Present'}): {exp.get('description') or ''}"
                ),
            }
        )
    for edu in structured.get("education") or []:
        year = edu.get("year")
        chunks.append(
            {"type": "education", "text": f"{_js_str(edu.get('degree'))}, {_js_str(edu.get('school'))} ({year if _truthy(year) else ''})"}
        )
    return chunks


def chunk_resume_version(version: dict[str, Any] | None, names: list[str] | None = None) -> list[dict[str, str]]:
    # Masked first (name, contact details, graduation year; MASK_PROTECTED_ATTRIBUTES), as in the JavaScript: chunks are what is embedded.
    # `names`: the account's name, masked in the structured text too.
    version = mask_resume_version(version or {}, None, names)
    structured = chunk_resume(version.get("structuredData") or {})
    if structured:
        return structured
    return chunk_text(version.get("rawText"), "text")


def chunk_job(job: dict[str, Any]) -> list[dict[str, str]]:
    body = "\n".join(str(p) for p in (job.get("title"), job.get("description")) if _truthy(p))
    chunks = chunk_text(body, "job")
    skills = (job.get("requirements") or {}).get("skills") or []
    if skills:
        chunks.append({"type": "job_skills", "text": f"Required skills: {', '.join(str(s) for s in skills)}"})
    return chunks
