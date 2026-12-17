"""Lightweight local PII redactor so sensitive identifiers never reach an LLM."""

from __future__ import annotations

import re
from typing import Tuple

from backend.models import SafetySummary

_UPI_RE = re.compile(r"\b[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}\b")
_PHONE_RE = re.compile(r"(?:\+91[\-\s]?)?\b[6-9]\d{9}\b")
_ACCT_RE = re.compile(r"\b(?:\d{4}[\s\-]?){2,4}\d{2,4}\b|\b[Xx*]{2,}\d{3,6}\b")
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


def redact_text(text: str) -> Tuple[str, int, list[str]]:
    """Replace sensitive financial identifiers with opaque tokens."""
    count = 0
    types: set[str] = set()

    def _sub(pattern: re.Pattern[str], label: str, tag: str, value: str) -> str:
        nonlocal count
        matches = pattern.findall(value)
        if matches:
            count += len(matches)
            types.add(tag)
        return pattern.sub(label, value)

    cleaned = text
    cleaned = _sub(_EMAIL_RE, "[EMAIL]", "email", cleaned)
    cleaned = _sub(_UPI_RE, "[UPI_ID]", "upi_id", cleaned)
    cleaned = _sub(_PHONE_RE, "[PHONE]", "phone", cleaned)
    cleaned = _sub(_ACCT_RE, "[ACCOUNT]", "account_number", cleaned)
    return cleaned, count, sorted(types)


def build_safety_summary(raw_notes: list[str]) -> SafetySummary:
    """Redact all transaction notes locally and capture proof metrics."""
    total_redacted = 0
    all_types: set[str] = set()
    sample = ""

    for note in raw_notes:
        if not note:
            continue
        cleaned, hits, hit_types = redact_text(note)
        total_redacted += hits
        all_types.update(hit_types)
        if hits > 0 and not sample:
            sample = cleaned[:140]

    if not sample and raw_notes:
        sample = redact_text(raw_notes[0])[0][:140]

    return SafetySummary(
        pii_items_redacted=total_redacted,
        redacted_types=sorted(all_types),
        math_verified_deterministically=True,
        sample_redacted_note=sample,
    )
