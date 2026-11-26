#!/usr/bin/env python3
"""
Train the delivery-time (ETA) model.

    python ml/train_eta.py

Features (exactly what the API sends to ml/eta_service at order time):
  distance_km       restaurant -> address distance
  hour              hour of day the order was placed (0-23)
  day_of_week       Monday = 0 ... Sunday = 6
  is_weekend        1 on Saturday/Sunday
  avg_prep_minutes  the restaurant's typical kitchen time
  items_count       total quantity in the order
  current_load      OTHER orders at the same restaurant in the previous 30 min
Target:
  actual_minutes    placed -> delivered (set by the trigger)

Method
 1. Load delivered orders with these features (current_load via a window
    function: COUNT(*) OVER (... RANGE INTERVAL 30 MINUTE PRECEDING)).
 2. TIME-BASED split: train on the first 80% of days, test on the last 20%.
    (A random split would let the model "see the future".)
 3. Fit LinearRegression and GradientBoostingRegressor; compare MAE and R2 on
    the test period, against the two formulas (baselines).
 4. Save the best model (lowest MAE) with joblib to ml/models/eta_model.joblib.
 5. Backfill orders.predicted_minutes for the TEST period (unseen by the model)
    so the admin dashboard can plot predicted vs actual.
 6. Write docs/ml_results.md.
"""
import time
from datetime import datetime
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.linear_model import LinearRegression
from sklearn.metrics import mean_absolute_error, r2_score

from db_util import ROOT, connect

FEATURES = ["distance_km", "hour", "day_of_week", "is_weekend", "avg_prep_minutes", "items_count", "current_load"]
TARGET = "actual_minutes"
MODEL_PATH = ROOT / "ml" / "models" / "eta_model.joblib"
RESULTS_MD = ROOT / "docs" / "ml_results.md"
TEST_SHARE = 0.20

SQL = """
WITH kitchen_load AS (              -- every order (any status) counts as kitchen load
                                    -- (named kitchen_load: LOAD is a reserved word)
  SELECT order_id,
         COUNT(*) OVER (PARTITION BY restaurant_id ORDER BY placed_at
                        RANGE BETWEEN INTERVAL 30 MINUTE PRECEDING AND CURRENT ROW) - 1 AS current_load
    FROM orders
), items AS (
  SELECT order_id, SUM(quantity) AS items_count FROM order_items GROUP BY order_id
)
SELECT o.order_id, o.placed_at, o.distance_km,
       HOUR(o.placed_at)                 AS hour,
       WEEKDAY(o.placed_at)              AS day_of_week,       -- Monday = 0
       WEEKDAY(o.placed_at) >= 5         AS is_weekend,
       r.avg_prep_minutes, i.items_count, l.current_load,
       o.estimated_minutes, o.actual_minutes
  FROM orders o
  JOIN restaurants r ON r.restaurant_id = o.restaurant_id
  JOIN items i       ON i.order_id = o.order_id
  JOIN kitchen_load l ON l.order_id = o.order_id
 WHERE o.status = 'delivered' AND o.actual_minutes IS NOT NULL
   AND o.actual_minutes > 0                -- ignore instant test deliveries (E2E/demo orders)
"""


def metrics(y, pred):
    return {"MAE": float(mean_absolute_error(y, pred)), "R2": float(r2_score(y, pred))}


def main():
    t0 = time.perf_counter()
    conn = connect()
    with conn.cursor() as cur:
        cur.execute(SQL)
        cols = [d[0] for d in cur.description]
        df = pd.DataFrame(cur.fetchall(), columns=cols)
    for c in FEATURES + [TARGET, "estimated_minutes"]:
        df[c] = pd.to_numeric(df[c])
    df["placed_at"] = pd.to_datetime(df["placed_at"])
    df = df.sort_values("placed_at").reset_index(drop=True)
    print(f"Loaded {len(df):,} delivered orders ({df.placed_at.min():%Y-%m-%d} .. {df.placed_at.max():%Y-%m-%d})")

    # --- time-based split on calendar days
    days = np.sort(df["placed_at"].dt.normalize().unique())
    cutoff = pd.Timestamp(days[int(len(days) * (1 - TEST_SHARE))])
    train, test = df[df.placed_at < cutoff], df[df.placed_at >= cutoff]
    print(f"Train: {len(train):,} orders before {cutoff:%Y-%m-%d} | Test: {len(test):,} orders from {cutoff:%Y-%m-%d}")

    # --- models
    candidates = {
        "LinearRegression": LinearRegression(),
        "GradientBoostingRegressor": GradientBoostingRegressor(n_estimators=300, max_depth=3, learning_rate=0.1,
                                                               subsample=0.8, random_state=42),
    }
    results, fitted = {}, {}
    for name, model in candidates.items():
        t = time.perf_counter()
        model.fit(train[FEATURES], train[TARGET])
        results[name] = metrics(test[TARGET], model.predict(test[FEATURES]))
        results[name]["train_s"] = time.perf_counter() - t
        fitted[name] = model
        print(f"  {name:<27} MAE {results[name]['MAE']:.2f} min   R2 {results[name]['R2']:.3f}   ({results[name]['train_s']:.1f}s)")

    # --- baselines (no learning)
    baselines = {
        "Formula at order time: 18 + 2.6*km": metrics(test[TARGET], test["estimated_minutes"]),
        "API fallback: avg_prep + 4*km": metrics(test[TARGET], test["avg_prep_minutes"] + 4 * test["distance_km"]),
    }
    for name, m in baselines.items():
        print(f"  {name:<35} MAE {m['MAE']:.2f} min   R2 {m['R2']:.3f}")

    best = min(results, key=lambda n: results[n]["MAE"])
    model = fitted[best]
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": model, "name": best, "features": FEATURES, "metrics": results[best],
                 "trained_at": datetime.now().isoformat(timespec="seconds"),
                 "train_rows": len(train), "cutoff": str(cutoff.date())}, MODEL_PATH)
    print(f"Best: {best} -> saved {MODEL_PATH.relative_to(ROOT)}")

    # --- explainability
    if hasattr(model, "feature_importances_"):
        explain = pd.Series(model.feature_importances_, index=FEATURES).sort_values(ascending=False)
        explain_title = "Feature importance (share of error reduction)"
    else:
        explain = pd.Series(model.coef_, index=FEATURES)
        explain_title = "Coefficients (minutes per unit)"
    lr = fitted["LinearRegression"]
    coefs = pd.Series(lr.coef_, index=FEATURES)

    # --- backfill predictions for the unseen test period (for the dashboard)
    preds = np.clip(np.round(model.predict(test[FEATURES])), 1, 600).astype(int)
    with conn.cursor() as cur:
        cur.execute("UPDATE orders SET predicted_minutes = NULL WHERE placed_at < %s", (cutoff.to_pydatetime(),))
        cur.executemany("UPDATE orders SET predicted_minutes = %s WHERE order_id = %s",
                        list(zip(preds.tolist(), test["order_id"].astype(int).tolist())))
    conn.commit()
    conn.close()
    print(f"Backfilled predicted_minutes for {len(preds):,} test-period orders")

    # --- sample predictions
    sample = test.sample(8, random_state=1).copy()
    sample["predicted"] = np.round(model.predict(sample[FEATURES])).astype(int)

    # --- report
    lines = [
        "# ML results: delivery-time (ETA) model",
        "",
        f"_Generated by `python ml/train_eta.py` on {datetime.now():%Y-%m-%d %H:%M}._",
        "",
        "## Setup",
        f"- Data: **{len(df):,} delivered orders**, {df.placed_at.min():%Y-%m-%d} to {df.placed_at.max():%Y-%m-%d}.",
        f"- **Time-based split**: train = orders before **{cutoff:%Y-%m-%d}** ({len(train):,}), "
        f"test = from that day on ({len(test):,}, last {int(TEST_SHARE * 100)}% of days). The model is always "
        "scored on days it has never seen, like real use.",
        f"- Features: `{'`, `'.join(FEATURES)}`. Target: `{TARGET}`.",
        "",
        "## Test-period results (lower MAE is better; R² = share of variance explained)",
        "",
        "| Model | MAE (min) | R² |",
        "|-------|----------:|---:|",
    ]
    for name, m in results.items():
        lines.append(f"| **{name}**{' (chosen)' if name == best else ''} | {m['MAE']:.2f} | {m['R2']:.3f} |")
    for name, m in baselines.items():
        lines.append(f"| baseline: {name} | {m['MAE']:.2f} | {m['R2']:.3f} |")
    b = baselines["Formula at order time: 18 + 2.6*km"]["MAE"]
    lines += [
        "",
        f"The chosen model's error is **{results[best]['MAE']:.2f} min** vs **{b:.2f} min** for the formula shown to "
        f"customers before (**{100 * (1 - results[best]['MAE'] / b):.0f}% lower**).",
        "",
        f"## {explain_title}: {best}",
        "",
        "| Feature | Value |", "|---|---:|",
        *[f"| {k} | {v:.3f} |" for k, v in explain.items()],
        "",
        "## LinearRegression coefficients (easy to explain)",
        "",
        "| Feature | Minutes per +1 |", "|---|---:|",
        *[f"| {k} | {v:+.2f} |" for k, v in coefs.items()],
        f"| (intercept) | {lr.intercept_:.2f} |",
        "",
        "Why boosting wins: the effect of `hour` is not a straight line (lunch and dinner peaks), which a linear model "
        "cannot represent with one coefficient, but trees can split on it.",
        "",
        "## Sample test predictions",
        "",
        "| order | km | hour | prep | items | load | actual | predicted | formula |",
        "|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
        *[f"| {r.order_id} | {r.distance_km:.2f} | {r.hour} | {r.avg_prep_minutes} | {r.items_count} | {r.current_load} | "
          f"{r.actual_minutes} | {r.predicted} | {r.estimated_minutes} |" for r in sample.itertuples()],
        "",
        "## Notes and limits",
        "- `avg_prep_minutes` is computed from the full history by the generator, so it carries a little information "
        "from the test period (mild leakage). In production it would be recomputed from past orders only.",
        "- The data is synthetic (see README), so these numbers show the method, not real-world accuracy.",
        f"- `orders.predicted_minutes` was backfilled for the {len(preds):,} test-period orders so the admin "
        "dashboard can plot predicted vs actual. New orders get it from the live service.",
        "",
        "## Serving",
        "- `ml/eta_service/main.py` (FastAPI) loads the saved model; `POST /predict` returns `predicted_minutes`.",
        "- Express calls it from `server/src/services/eta.js`, with a 1.5 s timeout and the fallback `avg_prep + 4*km`.",
    ]
    RESULTS_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote {RESULTS_MD.relative_to(ROOT)} in {time.perf_counter() - t0:.1f}s total")


if __name__ == "__main__":
    main()
