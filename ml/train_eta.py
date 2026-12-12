#!/usr/bin/env python3
"""
Train the delivery-time (ETA) model.

    python ml/train_eta.py          (also part of npm run db:seed)

Features (exactly what the API passes at order time):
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
    function: COUNT(*) OVER (... RANGE INTERVAL '30 minutes' PRECEDING)).
 2. TIME-BASED split: train on the first 80% of days, test on the last 20%.
    (A random split would let the model "see the future".)
 3. Fit LinearRegression and GradientBoostingRegressor; compare MAE and R2 on
    the test period, against the two formulas (baselines).
 4. Export the LinearRegression (intercept + 7 coefficients) into the table
    eta_model_coefficients. The SQL function predict_eta() computes the prediction
    from it: this is what the API uses in production. The script checks that SQL and
    scikit-learn give the same answers.
 5. Save the GradientBoostingRegressor to ml/models/eta_model.joblib for the optional
    FastAPI service (ml/eta_service).
 6. Backfill orders.predicted_minutes for the TEST period (unseen by the model) with
    the production model, so the admin dashboard can plot predicted vs actual.
 7. Write docs/ml_results_pg.md.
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
RESULTS_MD = ROOT / "docs" / "ml_results_pg.md"
PROD, BOOST = "LinearRegression", "GradientBoostingRegressor"
TEST_SHARE = 0.20

SQL = """
WITH kitchen_load AS (              -- every order (any status) counts as kitchen load
  SELECT order_id,
         COUNT(*) OVER (PARTITION BY restaurant_id ORDER BY placed_at
                        RANGE BETWEEN INTERVAL '30 minutes' PRECEDING AND CURRENT ROW) - 1 AS current_load
    FROM orders
), items AS (
  SELECT order_id, SUM(quantity) AS items_count FROM order_items GROUP BY order_id
), o AS (                           -- placed_local = Pakistan wall-clock time
  SELECT *, placed_at AT TIME ZONE 'Asia/Karachi' AS placed_local FROM orders
)
SELECT o.order_id, o.placed_local AS placed_at, o.distance_km,
       EXTRACT(HOUR FROM o.placed_local)::int                AS hour,
       EXTRACT(ISODOW FROM o.placed_local)::int - 1          AS day_of_week,       -- Monday = 0
       (EXTRACT(ISODOW FROM o.placed_local) >= 6)::int       AS is_weekend,
       r.avg_prep_minutes, i.items_count, l.current_load,
       o.estimated_minutes, o.actual_minutes
  FROM o
  JOIN restaurants r ON r.restaurant_id = o.restaurant_id
  JOIN items i       ON i.order_id = o.order_id
  JOIN kitchen_load l ON l.order_id = o.order_id
 WHERE o.status = 'delivered' AND o.actual_minutes IS NOT NULL
   AND o.actual_minutes > 0                -- ignore instant test deliveries (E2E/demo orders)
"""


def export_coefficients(cur, lr):
    """Replace the 8 rows of eta_model_coefficients with this model."""
    cur.execute("DELETE FROM eta_model_coefficients")
    cur.executemany("INSERT INTO eta_model_coefficients (feature, coefficient) VALUES (%s, %s)",
                    [("intercept", float(lr.intercept_))] + [(f, float(c)) for f, c in zip(FEATURES, lr.coef_)])


def check_sql_model(cur, lr, sample) -> float:
    """predict_eta() must equal scikit-learn. Returns the largest difference in minutes."""
    worst = 0.0
    expected = np.maximum(lr.predict(sample[FEATURES]), 1)
    for (_, row), want in zip(sample.iterrows(), expected):
        got = cur.execute("SELECT predict_eta(%s::numeric, %s::int, %s::int, %s::int, %s::numeric, %s::int, %s::int)",
                          [float(row.distance_km)] + [int(row[f]) for f in FEATURES[1:4]]
                          + [float(row.avg_prep_minutes), int(row.items_count), int(row.current_load)]).fetchone()[0]
        worst = max(worst, abs(float(got) - want))
    return worst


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

    lr, gbr = fitted[PROD], fitted[BOOST]
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": gbr, "name": BOOST, "features": FEATURES, "metrics": results[BOOST],
                 "trained_at": datetime.now().isoformat(timespec="seconds"),
                 "train_rows": len(train), "cutoff": str(cutoff.date())}, MODEL_PATH)
    print(f"Saved {BOOST} for the optional FastAPI service: {MODEL_PATH.relative_to(ROOT)}")

    importance = pd.Series(gbr.feature_importances_, index=FEATURES).sort_values(ascending=False)
    coefs = pd.Series(lr.coef_, index=FEATURES)

    with conn.cursor() as cur:
        export_coefficients(cur, lr)
        sql_diff = check_sql_model(cur, lr, test.sample(200, random_state=1))
        print(f"Exported {PROD} to eta_model_coefficients; predict_eta() vs scikit-learn on 200 orders: "
              f"largest difference {sql_diff:.3f} min")
        if sql_diff > 0.051:          # predict_eta rounds to 0.1
            raise SystemExit("predict_eta() does not match the trained model")

        # --- backfill predictions for the unseen test period (for the dashboard).
        # Sent once as a temporary table, then one UPDATE: fast over the internet too.
        preds = np.clip(np.round(lr.predict(test[FEATURES])), 1, 600).astype(int)
        cur.execute("CREATE TEMP TABLE new_predictions (order_id INTEGER PRIMARY KEY, minutes INTEGER) ON COMMIT DROP")
        with cur.copy("COPY new_predictions FROM STDIN") as copy:
            for oid, minutes in zip(test["order_id"].astype(int).tolist(), preds.tolist()):
                copy.write_row((oid, minutes))
        cur.execute("""UPDATE orders SET predicted_minutes = NULL
                        WHERE predicted_minutes IS NOT NULL AND placed_at < %s::timestamp AT TIME ZONE 'Asia/Karachi'""",
                    (cutoff.to_pydatetime(),))
        cur.execute("""UPDATE orders o SET predicted_minutes = p.minutes FROM new_predictions p
                        WHERE p.order_id = o.order_id AND o.predicted_minutes IS DISTINCT FROM p.minutes""")
    conn.commit()
    conn.close()
    print(f"Backfilled predicted_minutes for {len(preds):,} test-period orders ({PROD})")

    # --- sample predictions
    sample = test.sample(8, random_state=1).copy()
    sample["predicted"] = np.round(lr.predict(sample[FEATURES])).astype(int)
    sample["boosted"] = np.round(gbr.predict(sample[FEATURES])).astype(int)

    # --- report
    lines = [
        "# ML results: delivery-time (ETA) model, PostgreSQL version",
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
    used = {PROD: "used in production: SQL `predict_eta()`", BOOST: "optional FastAPI service"}
    for name, m in results.items():
        lines.append(f"| **{name}** ({used[name]}) | {m['MAE']:.2f} | {m['R2']:.3f} |")
    for name, m in baselines.items():
        lines.append(f"| baseline: {name} | {m['MAE']:.2f} | {m['R2']:.3f} |")
    b = baselines["Formula at order time: 18 + 2.6*km"]["MAE"]
    lin, boo = results[PROD]["MAE"], results[BOOST]["MAE"]
    lines += [
        "",
        f"- The model used in production is off by **{lin:.2f} min** on average, against **{b:.2f} min** for the plain "
        f"formula (**{100 * (1 - lin / b):.0f}% lower**).",
        f"- Gradient boosting reaches **{boo:.2f} min**, {abs(round(lin, 2) - round(boo, 2)):.2f} min {'better' if boo < lin else 'worse'} than the "
        "linear model. That difference is the price of running without a Python server.",
        f"- The SQL function was checked against scikit-learn on 200 test orders: largest difference {sql_diff:.3f} min "
        "(it rounds to 0.1).",
        "",
        "## LinearRegression: the numbers in `eta_model_coefficients`",
        "",
        "| Feature | Minutes per +1 |", "|---|---:|",
        *[f"| {k} | {v:+.3f} |" for k, v in coefs.items()],
        f"| (intercept) | {lr.intercept_:.3f} |",
        "",
        f"## {BOOST}: feature importance (share of error reduction)",
        "",
        "| Feature | Value |", "|---|---:|",
        *[f"| {k} | {v:.3f} |" for k, v in importance.items()],
        "",
        "The effect of `hour` is not a straight line (lunch and dinner peaks). A linear model has one coefficient for it, "
        "trees can split on it.",
        "",
        "## Sample test predictions",
        "",
        "| order | km | hour | prep | items | load | actual | linear (production) | boosting | formula |",
        "|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
        *[f"| {r.order_id} | {r.distance_km:.2f} | {r.hour} | {r.avg_prep_minutes} | {r.items_count} | {r.current_load} | "
          f"{r.actual_minutes} | {r.predicted} | {r.boosted} | {r.estimated_minutes} |" for r in sample.itertuples()],
        "",
        "## Notes and limits",
        "- `avg_prep_minutes` is computed from the full history by the generator, so it carries a little information "
        "from the test period (mild leakage). In production it would be recomputed from past orders only.",
        "- The data is synthetic (see README), so these numbers show the method, not real-world accuracy.",
        f"- `orders.predicted_minutes` holds the production model's predictions for the {len(preds):,} test-period orders, "
        "so the chart on the admin dashboard shows the model that customers really get.",
        "",
        "## Serving",
        "1. `ETA_SERVICE_URL` set: the API asks the FastAPI service (boosting) with a short timeout.",
        "2. Otherwise, or if that fails: `SELECT predict_eta(...)` in the database (linear). This is the normal case.",
        "3. No trained model in the database: the formula `avg_prep + 4*km`.",
    ]
    RESULTS_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote {RESULTS_MD.relative_to(ROOT)} in {time.perf_counter() - t0:.1f}s total")


if __name__ == "__main__":
    main()
