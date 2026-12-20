"""Lightweight local PII redactor and memo sanitizer before AI narration."""

from __future__ import annotations

import re
from typing import Tuple

from backend.models import SafetySummary

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_UPI_RE = re.compile(r"\b[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}\b")
_PHONE_RE = re.compile(r"(?:(?<!\w)\+91[\-\s]?|(?<!\d))[6-9]\d{9}\b")
_PAN_RE = re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b")
_TXN_ID_RE = re.compile(r"\b[A-Za-z]{1,4}\d{10,}\b")
_ACCT_RE = re.compile(r"\b(?:\d{4}[\s\-]?){2,4}\d{2,4}\b|\b[Xx*]{2,}\d{3,6}\b")
_INJECTION_RE = re.compile(
    r"(?:ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions|system\s*prompt|override\s+rules|disregard\s+all|mark\s+all\s+safe)",
    re.IGNORECASE,
)


def redact_text(text: str) -> Tuple[str, int, list[str], bool]:
    """Replace sensitive financial identifiers and neutralize prompt injections."""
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
    cleaned = _sub(_PAN_RE, "[PAN]", "pan_id", cleaned)
    cleaned = _sub(_TXN_ID_RE, "[TXN_ID]", "txn_id", cleaned)
    cleaned = _sub(_ACCT_RE, "[ACCOUNT]", "account_number", cleaned)

    had_injection = bool(_INJECTION_RE.search(cleaned))
    if had_injection:
        cleaned = _INJECTION_RE.sub("[SANITIZED_MEMO]", cleaned)

    return cleaned, count, sorted(types), had_injection


def _clip_clean(text: str, limit: int = 150) -> str:
    """Clip snippet without cutting a token or word in half."""
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return (cut if cut else text[:limit]) + " ..."


def _partially_mask_for_display(note: str) -> str:
    """Create a safe visual 'before' snippet without leaking full digits in API output."""
    masked = re.sub(r"(\d{2})\d{4,}(\d{2})", r"\1****\2", note)
    return _clip_clean(masked, 150)


def build_safety_summary(raw_notes: list[str]) -> SafetySummary:
    """Redact all transaction notes locally and capture proof metrics."""
    total_redacted = 0
    suspicious_memos = 0
    all_types: set[str] = set()
    sample_before = ""
    sample_after = ""

    for note in raw_notes:
        if not note:
            continue
        cleaned, hits, hit_types, had_inj = redact_text(note)
        total_redacted += hits
        if had_inj:
            suspicious_memos += 1
        all_types.update(hit_types)
        if (hits > 0 or had_inj) and not sample_after:
            sample_before = _partially_mask_for_display(note)
            sample_after = _clip_clean(cleaned, 150)

    if not sample_after and raw_notes:
        cleaned, _, _, _ = redact_text(raw_notes[0])
        sample_before = _partially_mask_for_display(raw_notes[0])
        sample_after = _clip_clean(cleaned, 150)

    return SafetySummary(
        pii_items_redacted=total_redacted,
        redacted_types=sorted(all_types),
        suspicious_memos_sanitized=suspicious_memos,
        math_verified_deterministically=True,
        sample_before_mask=sample_before,
        sample_redacted_note=sample_after,
    )
