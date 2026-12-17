"""Parsers for Indian UPI/Bank SMS alerts, PDF statements, CSVs, and realistic demo data."""

from __future__ import annotations

import csv
import io
import random
import re
from datetime import datetime, timedelta
from typing import Iterable

import pdfplumber

from backend.models import Transaction

_AMOUNT_RE = re.compile(
    r"(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.\d{1,2})?)",
    re.IGNORECASE,
)
_BARE_AMOUNT_RE = re.compile(r"\b([0-9]{1,3}(?:,[0-9]{2,3})+(?:\.\d{1,2})?|\d+\.\d{2})\b")
_DATE_PATTERNS = (
    ("%d-%m-%Y", re.compile(r"\b(\d{2}-\d{2}-\d{4})\b")),
    ("%d/%m/%Y", re.compile(r"\b(\d{2}/\d{2}/\d{4})\b")),
    ("%Y-%m-%d", re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")),
    ("%d-%b-%Y", re.compile(r"\b(\d{1,2}-[A-Za-z]{3}-\d{4})\b")),
    ("%d %b %Y", re.compile(r"\b(\d{1,2}\s+[A-Za-z]{3}\s+\d{4})\b")),
    ("%d-%m-%y", re.compile(r"\b(\d{2}-\d{2}-\d{2})\b")),
    ("%d/%m/%y", re.compile(r"\b(\d{2}/\d{2}/\d{2})\b")),
)
_TIME_RE = re.compile(r"\b(\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)\b", re.IGNORECASE)
_MERCHANT_RE = re.compile(
    r"(?:to\s+VPA\s+|to\s+|at\s+|paid\s+to\s+|UPI/[A-Z]+/|UPI-)([A-Za-z0-9@._&\-\s]{2,36})",
    re.IGNORECASE,
)


def _clean_amount(raw: str) -> float:
    return float(raw.replace(",", "").strip())


def _extract_datetime(line: str, fallback_idx: int) -> datetime:
    parsed_date: datetime | None = None
    for fmt, pattern in _DATE_PATTERNS:
        match = pattern.search(line)
        if match:
            try:
                parsed_date = datetime.strptime(match.group(1), fmt)
                break
            except ValueError:
                continue

    if parsed_date is None:
        base = datetime(2026, 12, 18, 12, 0) - timedelta(days=fallback_idx * 2)
        parsed_date = base

    time_match = _TIME_RE.search(line)
    if time_match:
        raw_t = time_match.group(1).strip().upper()
        for t_fmt in ("%I:%M %p", "%I:%M%p", "%H:%M:%S", "%H:%M"):
            try:
                t_val = datetime.strptime(raw_t, t_fmt)
                return parsed_date.replace(hour=t_val.hour, minute=t_val.minute)
            except ValueError:
                continue

    return parsed_date.replace(hour=14, minute=0)


def _extract_merchant(line: str) -> str:
    match = _MERCHANT_RE.search(line)
    if match:
        candidate = match.group(1).strip(" .,-:/")
        candidate = re.split(r"\b(?:on|via|ref|utr|bal|avl)\b", candidate, maxsplit=1, flags=re.IGNORECASE)[0]
        if "@" in candidate:
            candidate = candidate.split("@", 1)[0]
        cleaned = re.sub(r"[^A-Za-z0-9\s&]", " ", candidate).strip()
        if cleaned:
            return cleaned[:28].title()

    known = [
        "Zomato",
        "Swiggy",
        "Zepto",
        "Blinkit",
        "Uber",
        "Ola",
        "Rapido",
        "Amazon",
        "Flipkart",
        "IRCTC",
        "Netflix",
        "Spotify",
        "YouTube",
        "Chai Point",
        "Starbucks",
        "Airtel",
        "Jio",
    ]
    lower = line.lower()
    for name in known:
        if name.lower() in lower:
            return name
    return "UPI Merchant"


def parse_sms_text(raw_text: str, source: str = "sms") -> list[Transaction]:
    """Parse pasted Indian bank/UPI SMS alerts or raw statement lines."""
    lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
    txs: list[Transaction] = []

    for idx, line in enumerate(lines):
        lower = line.lower()
        if any(skip in lower for skip in ("credited", "received", "refund", "opening balance", "closing balance")):
            if "debited" not in lower and "spent" not in lower and "paid" not in lower:
                continue

        amt_match = _AMOUNT_RE.search(line) or _BARE_AMOUNT_RE.search(line)
        if not amt_match:
            continue

        try:
            amount = _clean_amount(amt_match.group(1))
        except ValueError:
            continue

        if amount <= 0 or amount > 5_000_000:
            continue

        txs.append(
            Transaction(
                timestamp=_extract_datetime(line, idx),
                amount=round(amount, 2),
                merchant=_extract_merchant(line),
                raw_note=line[:240],
                direction="debit",
                source=source,
            )
        )

    return sorted(txs, key=lambda t: t.timestamp)


def parse_csv_bytes(data: bytes) -> list[Transaction]:
    """Parse common Indian bank/UPI CSV exports flexibly."""
    text = data.decode("utf-8-sig", errors="ignore")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        return parse_sms_text(text, source="csv")

    txs: list[Transaction] = []
    for idx, row in enumerate(reader):
        norm = {str(k).strip().lower(): (v or "").strip() for k, v in row.items() if k}

        amount_str = (
            norm.get("debit")
            or norm.get("withdrawal")
            or norm.get("withdrawal amt.")
            or norm.get("amount")
            or norm.get("dr")
            or ""
        )
        if not amount_str:
            continue
        cleaned_amt = re.sub(r"[^\d.]", "", amount_str)
        if not cleaned_amt:
            continue
        amount = float(cleaned_amt)
        if amount <= 0:
            continue

        date_str = (
            norm.get("date")
            or norm.get("txn date")
            or norm.get("transaction date")
            or norm.get("value date")
            or ""
        )
        note = (
            norm.get("narration")
            or norm.get("description")
            or norm.get("particulars")
            or norm.get("merchant")
            or norm.get("remarks")
            or "UPI Payment"
        )
        ts = _extract_datetime(f"{date_str} {note}", idx)
        txs.append(
            Transaction(
                timestamp=ts,
                amount=round(amount, 2),
                merchant=_extract_merchant(note),
                raw_note=note[:240],
                direction="debit",
                source="csv",
            )
        )

    return sorted(txs, key=lambda t: t.timestamp) if txs else parse_sms_text(text, source="csv")


def parse_pdf_bytes(data: bytes) -> list[Transaction]:
    """Extract text lines from PhonePe, GPay, or Indian bank PDF statements."""
    extracted_lines: list[str] = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages[:30]:
            text = page.extract_text() or ""
            if text:
                extracted_lines.extend(text.splitlines())

    return parse_sms_text("\n".join(extracted_lines), source="pdf")


def generate_demo_transactions(seed: int = 2026) -> list[Transaction]:
    """Generate a realistic 2026 Indian student UPI dataset for 1-click demos."""
    rng = random.Random(seed)
    txs: list[Transaction] = []

    daily_merchants = [
        ("Chai Sutta Bar", 35, 95, 17),
        ("Zomato", 180, 460, 22),
        ("Swiggy Instamart", 140, 420, 23),
        ("Rapido", 45, 130, 10),
        ("Metro Card", 100, 250, 9),
        ("Blinkit", 95, 340, 21),
        ("Uber", 150, 480, 20),
    ]

    # Jan-Nov steady baseline with an intentional 9-day zero-spend streak in August (after day 19 autopays)
    start = datetime(2026, 1, 5)
    for day_offset in range(0, 329, 3):
        day = start + timedelta(days=day_offset)
        if datetime(2026, 8, 20) <= day <= datetime(2026, 8, 29):
            continue  # 9+ day zero-spend streak
        merchant, lo, hi, typical_hr = rng.choice(daily_merchants)
        hr = max(0, min(23, typical_hr + rng.randint(-2, 2)))
        amt = round(rng.uniform(lo, hi), 0)
        txs.append(
            Transaction(
                timestamp=day.replace(hour=hr, minute=rng.randint(5, 55)),
                amount=amt,
                merchant=merchant,
                raw_note=f"UPI/DR/{rng.randint(100000,999999)}/{merchant.lower().replace(' ', '')}@okaxis Acc XX4821",
                source="aa_demo",
            )
        )

    # Monthly recurring subscriptions (Jan-1 traps!)
    subs = [
        ("Netflix India", 649.0, 11),
        ("Spotify Student", 59.0, 14),
        ("ChatGPT Plus", 1950.0, 19),
    ]
    for month in range(1, 13):
        for name, amt, day_num in subs:
            txs.append(
                Transaction(
                    timestamp=datetime(2026, month, day_num, 8, 30),
                    amount=amt,
                    merchant=name,
                    raw_note=f"AUTOPAY SI {name} UPI/raj.student@oksbi +919876543210",
                    source="aa_demo",
                )
            )

    # December winter & cold-wave surge (late-night food, winter shopping, fog cabs)
    dec_burst = [
        (datetime(2026, 12, 2, 23, 40), 540.0, "Zomato", "Late night winter momos via raj@oksbi"),
        (datetime(2026, 12, 4, 23, 55), 620.0, "Swiggy", "Hot chocolate & biryani cold night"),
        (datetime(2026, 12, 6, 1, 15), 890.0, "Uber", "Dense fog late cab home"),
        (datetime(2026, 12, 8, 22, 50), 2499.0, "Uniqlo India", "Winter thermal fleece hoodie"),
        (datetime(2026, 12, 10, 0, 45), 480.0, "Blinkit", "Midnight Maggi & ginger chai pack"),
        (datetime(2026, 12, 12, 2, 14), 4899.0, "MakeMyTrip", "Last minute winter hill bus & stay"),
        (datetime(2026, 12, 14, 23, 20), 710.0, "Zomato", "Winter cravings order"),
        (datetime(2026, 12, 16, 19, 30), 1450.0, "Amazon India", "Secret Santa gifts & warm socks"),
        (datetime(2026, 12, 17, 1, 5), 640.0, "Uber", "Late fog surge cab"),
    ]
    for ts, amt, merch, note in dec_burst:
        txs.append(
            Transaction(
                timestamp=ts,
                amount=amt,
                merchant=merch,
                raw_note=f"{note} Acc XXXX9102",
                source="aa_demo",
            )
        )

    return sorted(txs, key=lambda t: t.timestamp)
