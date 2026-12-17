# RupeeWrapped 2026

**Your Matiks / Spotify-style Year-End Money Wrapped — powered by ML & AWS Strands Agents.**

Built for **AWS WinterHacks 2026**: uncovers your December winter spending surge, longest zero-spend streak, `IsolationForest` spending anomalies, and silent Jan-1 recurring subscription traps from Indian **Bank/PhonePe PDFs**, **raw UPI SMS alerts**, or **1-click simulated Account Aggregator demo data** — while masking sensitive PII locally before any AI narration.

## Tech Stack
- **Backend:** FastAPI, Python 3.13, `pdfplumber`
- **ML:** `scikit-learn` (`IsolationForest` anomaly detection + recurring cadence clustering)
- **AI & AWS Open Source:** `strands-agents` (supports Gemini, OpenAI, Amazon Bedrock, or deterministic fallback) + `boto3` (DynamoDB & S3 via LocalStack or AWS)
- **Frontend:** Animated 6-card dark-mode Wrapped story viewer + PNG poster export (`html2canvas`)

## Quickstart

```powershell
# 1. Activate venv
.\.venv\Scripts\Activate.ps1

# 2. Install dependencies
pip install -r requirements.txt

# 3. Run app
uvicorn backend.main:app --reload
```

Open `http://127.0.0.1:8000` in your browser!

## Optional: Local AWS (DynamoDB + S3 via LocalStack)
```powershell
docker compose up -d
```
Copy `.env.example` to `.env` and set `USE_AWS_STORAGE=true` (and optionally `LLM_PROVIDER=gemini` or `openai` with your API key).

## Run Tests
```powershell
pytest
```
