"""FastAPI entrypoint for RupeeWrapped."""

from __future__ import annotations

import uuid
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.agent.wrapped_narrator import generate_story_copy
from backend.ml.insights import compute_wrapped_metrics
from backend.models import Transaction, WrappedResponse
from backend.parsers.indian_finance import (
    generate_demo_transactions,
    parse_csv_bytes,
    parse_pdf_bytes,
    parse_sms_text,
)
from backend.safety.pii_guard import build_safety_summary
from backend.storage.aws_store import get_wrapped_session, save_wrapped_session

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"

app = FastAPI(title="RupeeWrapped API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class TextAnalyzeRequest(BaseModel):
    raw_text: str = Field(..., min_length=10)


def _build_response(txs: list[Transaction], source_type: str) -> WrappedResponse:
    if not txs:
        raise HTTPException(
            status_code=400,
            detail="Could not find valid debit transactions. Try bank/PhonePe PDF, CSV, or SMS lines with amounts like Rs 250.",
        )

    metrics = compute_wrapped_metrics(txs)
    safety = build_safety_summary([t.raw_note for t in txs])
    story = generate_story_copy(metrics)

    response = WrappedResponse(
        session_id=str(uuid.uuid4())[:8],
        source_type=source_type,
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


@app.post("/api/demo", response_model=WrappedResponse)
def run_demo() -> WrappedResponse:
    txs = generate_demo_transactions()
    return _build_response(txs, source_type="simulated_aa_demo")


@app.post("/api/analyze-text", response_model=WrappedResponse)
def analyze_text(payload: TextAnalyzeRequest) -> WrappedResponse:
    txs = parse_sms_text(payload.raw_text, source="sms")
    return _build_response(txs, source_type="upi_sms")


@app.post("/api/analyze-file", response_model=WrappedResponse)
async def analyze_file(file: UploadFile = File(...)) -> WrappedResponse:
    filename = (file.filename or "").lower()
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    if filename.endswith(".pdf"):
        txs = parse_pdf_bytes(content)
        src = "pdf_statement"
    elif filename.endswith(".csv"):
        txs = parse_csv_bytes(content)
        src = "csv_statement"
    else:
        txs = parse_sms_text(content.decode("utf-8", errors="ignore"), source="text_file")
        src = "text_statement"

    return _build_response(txs, source_type=src)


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
    return {"message": "RupeeWrapped API is running. Add frontend/index.html to view the UI."}
