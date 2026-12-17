"""Smoke tests for RupeeWrapped parsers, ML insights, PII guard, and API endpoints."""

from fastapi.testclient import TestClient

from backend.main import app
from backend.parsers.indian_finance import parse_sms_text
from backend.safety.pii_guard import redact_text

client = TestClient(app)


def test_pii_redaction_masks_upi_and_phone():
    raw = "Rs. 450 debited via UPI to raj.kumar@oksbi phone +919876543210 Acc XX4821"
    cleaned, hits, types = redact_text(raw)
    assert "raj.kumar@oksbi" not in cleaned
    assert "9876543210" not in cleaned
    assert hits >= 2
    assert "upi_id" in types


def test_sms_parser_extracts_indian_upi_lines():
    sample = (
        "Rs. 240.00 debited via UPI on 14-12-2026 23:40 to VPA zomato@okaxis Ref 112233\n"
        "INR 649.00 spent on 11-12-2026 08:30 at Netflix India"
    )
    txs = parse_sms_text(sample)
    assert len(txs) == 2
    assert txs[0].amount == 649.0 or txs[1].amount == 649.0


def test_demo_endpoint_returns_wrapped_payload():
    resp = client.post("/api/demo")
    assert resp.status_code == 200
    body = resp.json()
    assert body["metrics"]["transaction_count"] > 50
    assert body["metrics"]["longest_zero_spend_streak_days"] >= 8
    assert len(body["metrics"]["subscriptions"]) >= 2
    assert body["safety"]["pii_items_redacted"] > 0
