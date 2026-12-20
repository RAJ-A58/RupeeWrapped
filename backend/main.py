"""FastAPI entrypoint for RupeeWrapped."""

from __future__ import annotations

import uuid
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Body, FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.agent.wrapped_narrator import answer_wrapped_question, generate_story_copy
from backend.ml.insights import compute_wrapped_metrics
from backend.models import (
    AskRequest,
    AskResponse,
    DemoRequest,
    Transaction,
    WrappedMetrics,
    WrappedResponse,
)
from backend.parsers.indian_finance import (
    generate_demo_transactions,
    get_sample_sms_text,
    parse_aa_json_bytes,
    parse_csv_bytes,
    parse_pdf_bytes,
    parse_sms_text,
)
from backend.safety.pii_guard import build_safety_summary
from backend.storage.aws_store import get_wrapped_session, save_wrapped_session

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(title="RupeeWrapped API", version="0.2.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class TextAnalyzeRequest(BaseModel):
    raw_text: str = Field(..., min_length=8)


def _build_response(txs: list[Transaction], source_type: str, bank_label: str = "UPI Statement") -> WrappedResponse:
    if not txs:
        raise HTTPException(
            status_code=400,
            detail="Could not find valid debit transactions. Try a bank/PhonePe PDF, CSV, AA JSON, or SMS lines with amounts like Rs 250.",
        )

    metrics = compute_wrapped_metrics(txs)
    safety = build_safety_summary([t.raw_note for t in txs])
    story = generate_story_copy(metrics)

    response = WrappedResponse(
        session_id=str(uuid.uuid4())[:8],
        source_type=source_type,
        bank_label=bank_label,
        metrics=metrics,
        safety=safety,
        story=story,
        stored_in_aws=False,
    )
    stored = save_wrapped_session(response)
    response.stored_in_aws = stored
    return response


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "rupeewrapped"}


@app.get("/api/sample-sms")
def sample_sms() -> dict[str, str]:
    return {"raw_text": get_sample_sms_text()}


@app.post("/api/demo", response_model=WrappedResponse)
def run_demo(payload: DemoRequest | None = Body(default=None)) -> WrappedResponse:
    bank_name = payload.bank_name if payload else "HDFC Bank"
    txs = generate_demo_transactions()
    return _build_response(txs, source_type="simulated_aa_demo", bank_label=f"{bank_name} (AA Demo)")


@app.post("/api/analyze-text", response_model=WrappedResponse)
def analyze_text(payload: TextAnalyzeRequest) -> WrappedResponse:
    txs = parse_sms_text(payload.raw_text, source="sms")
    return _build_response(txs, source_type="upi_sms", bank_label="UPI SMS Alerts")


@app.post("/api/analyze-file", response_model=WrappedResponse)
async def analyze_file(file: UploadFile = File(...)) -> WrappedResponse:
    filename = (file.filename or "").lower()
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    if filename.endswith(".pdf"):
        try:
            txs = parse_pdf_bytes(content)
        except Exception as exc:
            raise HTTPException(
                status_code=400,
                detail="Could not read PDF (it may be password-protected). Open it in Chrome, Print -> Save as PDF to unlock, or upload CSV.",
            ) from exc
        src = "pdf_statement"
    elif filename.endswith(".csv"):
        txs = parse_csv_bytes(content)
        src = "csv_statement"
    elif filename.endswith(".json"):
        txs = parse_aa_json_bytes(content)
        src = "aa_json"
    else:
        txs = parse_sms_text(content.decode("utf-8", errors="ignore"), source="text_file")
        src = "text_statement"

    return _build_response(txs, source_type=src, bank_label=file.filename or "Uploaded Statement")


@app.post("/api/ask", response_model=AskResponse)
def ask_wrapped(payload: AskRequest) -> AskResponse:
    session = get_wrapped_session(payload.session_id)
    if not session:
        raise HTTPException(status_code=404, detail="Wrapped session not found. Generate a Wrapped first.")

    metrics = WrappedMetrics(**session["metrics"])
    answer, provider_used = answer_wrapped_question(metrics, payload.question)
    return AskResponse(
        session_id=payload.session_id,
        provider_used=provider_used,
        answer=answer,
    )


@app.get("/api/session/{session_id}")
def get_session(session_id: str):
    item = get_wrapped_session(session_id)
    if not item:
        raise HTTPException(status_code=404, detail="Session not found.")
    return item


if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
def serve_home():
    index_path = FRONTEND_DIR / "index.html"
    if index_path.exists():
        return FileResponse(str(index_path))
    return {"message": "RupeeWrapped API is running."}
