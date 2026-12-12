"""
ETA prediction service (FastAPI). OPTIONAL: without it the API uses the SQL function
predict_eta() (db/postgres/ml.sql). With it, customers get the slightly better
gradient-boosting model.

Start (from the project root):
    python -m uvicorn main:app --app-dir ml/eta_service --port 8001

Endpoints
  GET  /health   -> {"ok": true, "model": "...", "trained_at": "..."}
  POST /predict  -> {"predicted_minutes": 31.4, "model": "GradientBoostingRegressor"}
       body: {"distance_km": 3.2, "hour": 19, "day_of_week": 4, "is_weekend": 0,
              "avg_prep_minutes": 17, "items_count": 3, "current_load": 2}

The Express API calls /predict when ETA_SERVICE_URL is set, with a short timeout, and
falls back to SQL if this service is down, so the shop keeps working without it.
Deploying it for free: docs/DEPLOY_NEON_VERCEL.md
"""
from pathlib import Path

import joblib
import pandas as pd
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

MODEL_PATH = Path(__file__).resolve().parents[1] / "models" / "eta_model.joblib"

app = FastAPI(title="Dastarkhwan ETA service")
bundle = None   # loaded once at startup: {"model", "name", "features", "metrics", ...}


class Features(BaseModel):
    """Input validation: FastAPI returns 422 automatically if a field is missing or out of range."""
    distance_km: float = Field(ge=0, le=100)
    hour: int = Field(ge=0, le=23)
    day_of_week: int = Field(ge=0, le=6)          # Monday = 0
    is_weekend: int = Field(ge=0, le=1)
    avg_prep_minutes: float = Field(ge=0, le=180)
    items_count: int = Field(ge=1, le=200)
    current_load: int = Field(ge=0, le=1000)


@app.on_event("startup")
def load_model():
    global bundle
    bundle = joblib.load(MODEL_PATH)      # trained by ml/train_eta.py


@app.get("/health")
def health():
    return {"ok": bundle is not None, "model": bundle and bundle["name"], "trained_at": bundle and bundle["trained_at"],
            "test_mae": bundle and round(bundle["metrics"]["MAE"], 2)}


@app.post("/predict")
def predict(f: Features):
    if bundle is None:
        raise HTTPException(503, "model not loaded")
    # One-row DataFrame with the columns in the exact training order.
    row = pd.DataFrame([[getattr(f, c) for c in bundle["features"]]], columns=bundle["features"])
    minutes = float(bundle["model"].predict(row)[0])
    return {"predicted_minutes": round(max(minutes, 1.0), 1), "model": bundle["name"]}
