# RupeeWrapped 2026

**Your Matiks / Spotify-style Year-End Money Wrapped — powered by `scikit-learn` ML, local PII redaction, and AWS Strands Agents.**

Built for **AWS WinterHacks 2026**: turns messy Indian **Bank / PhonePe / GPay PDF statements**, **raw UPI SMS alerts**, **CSV**, **RBI Account Aggregator (AA) JSON**, or a **1-click Simulated AA Consent Demo** into an animated **8-card Wrapped story** with PNG poster export and tool-grounded Q&A.

## Highlights
- **Multi-Source Indian Parser (`backend/parsers/indian_finance.py`):** Handles multi-line PhonePe/GPay PDFs (`pdfplumber`), HDFC/SBI/ICICI SMS alerts, CSVs (filtering credits), and ReBIT AA JSON.
- **ML & Deterministic Analytics (`backend/ml/insights.py`):**
  - 12-month **December Winter Surge** sparkline & cold-wave multiplier
  - Matiks-style **Longest Zero-Spend Streak** & **Subscription Hygiene Score**
  - `scikit-learn` **`IsolationForest`** anomaly spotlight with Z-score
  - Recurring monthly autopay detector + live **Jan-1 Trap Cancel Simulator**
- **Local Privacy & Prompt-Safety (`backend/safety/pii_guard.py`):** Masks UPI IDs, phone numbers, account numbers, PANs, and neutralizes suspicious prompt-injection memos *before* AI narration.
- **AWS Strands Agents (`backend/agent/wrapped_narrator.py`):** Generates punchy Wrapped lines and answers follow-up questions via `@tool`-grounded queries (supports Gemini, OpenAI, Amazon Bedrock, or zero-key deterministic fallback).
- **AWS Persistence & Serverless Ready:** `boto3` DynamoDB + S3 adapter ([aws_store.py](file:///e:/winterhacks/backend/storage/aws_store.py)), LocalStack [docker-compose.yml](file:///e:/winterhacks/docker-compose.yml), and AWS SAM [template.yaml](file:///e:/winterhacks/template.yaml) + [lambda_handler.py](file:///e:/winterhacks/backend/lambda_handler.py).

---

## Quickstart (Runs Immediately Without API Keys)

```powershell
# 1. Activate venv
.\.venv\Scripts\Activate.ps1

# 2. Run the app
uvicorn backend.main:app --reload
```

Open `http://127.0.0.1:8000` in your browser!

## Run Tests
```powershell
pytest -v
```

---

## Placeholders to Fill Later (Optional Upgrades Before Submission)

Create a `.env` file by copying `.env.example` and dropping in whichever credentials you want to use:

| Placeholder in `.env` | Purpose | Default if left blank |
|---|---|---|
| `LLM_PROVIDER` & `GEMINI_API_KEY` (or `OPENAI_API_KEY`) | Enables live LLM storytelling & `@tool` Q&A via **AWS Strands Agents** (`gemini`, `openai`, or `bedrock`) | `fallback` (deterministic built-in narrator still works!) |
| `USE_AWS_STORAGE=true` + `AWS_ENDPOINT_URL=http://localhost:4566` | Persists Wrapped sessions to **LocalStack DynamoDB + S3** (`docker compose up -d`) | `false` (in-memory store) |
| Real AWS credentials (`AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`) | Deploy live via `sam build && sam deploy --guided` using [template.yaml](file:///e:/winterhacks/template.yaml) | Local run |

### Suggested <3-Minute Demo Video Flow
1. **0:00–0:35:** Problem — why raw Indian bank PDFs/SMS are messy and risky to paste into generic AI chatbots.
2. **0:35–1:30:** Click **AA Consent Demo** (or paste real UPI SMS / upload a PDF) and swipe through the **8 Wrapped cards** (Winter Surge chart, Top Obsessions, `IsolationForest` Anomaly, Interactive Jan-1 Trap toggle).
3. **1:30–2:15:** Show **Card 7 (Local Privacy & AI Safety)** proving `0 PII leaked` + prompt-injection memo neutralized, then ask a follow-up question in the **Strands Tools** box and click **Save PNG**.
4. **2:15–2:50:** Briefly flash the architecture (`FastAPI` + `scikit-learn` + `strands-agents` + `DynamoDB/S3` + `SAM`).
