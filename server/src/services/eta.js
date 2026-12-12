// Delivery-time estimate. Three sources, best first:
//  1. ETA_SERVICE_URL is set: the optional FastAPI service (gradient boosting).
//  2. the SQL function predict_eta(): the trained linear model inside the database.
//     This is the normal case on Vercel; no extra server is involved.
//  3. the formula avg_prep_minutes + 4 * distance_km, when no model has been trained.
// A failure only moves on to the next source, so ordering never breaks.
const { query } = require('../db');

const ML_TIMEOUT_MS = 1500;

// Features exactly as ml/train_eta.py defines them, "now" in Pakistan time.
// current_load = OTHER orders at this restaurant in the last 30 minutes
// (excludeOrderId: when called right after placing an order, don't count it).
async function buildFeatures(restaurantId, distanceKm, itemsCount, excludeOrderId = 0) {
  const [r] = await query(
    `SELECT r.avg_prep_minutes,
            EXTRACT(HOUR FROM t.pkt)::int       AS hour,
            EXTRACT(ISODOW FROM t.pkt)::int - 1 AS day_of_week,        -- Monday = 0 ... Sunday = 6
            (SELECT COUNT(*) FROM orders o
              WHERE o.restaurant_id = r.restaurant_id
                AND o.order_id <> $1
                AND o.placed_at >= now() - INTERVAL '30 minutes') AS current_load
       FROM restaurants r
      CROSS JOIN (SELECT now() AT TIME ZONE 'Asia/Karachi' AS pkt) t
      WHERE r.restaurant_id = $2`,
    [excludeOrderId, restaurantId]
  );
  if (!r) return null;
  return {
    distance_km: Number(distanceKm),
    hour: r.hour,
    day_of_week: r.day_of_week,
    is_weekend: r.day_of_week >= 5 ? 1 : 0,
    avg_prep_minutes: r.avg_prep_minutes,
    items_count: Math.round(Number(itemsCount)) || 1,
    current_load: r.current_load,
  };
}

function fallbackMinutes(features) {
  return Math.round(features.avg_prep_minutes + 4 * features.distance_km);
}

// 1. the optional service. null = not configured, unreachable, too slow or a bad reply.
async function fromService(features) {
  if (!process.env.ETA_SERVICE_URL) return null;
  try {
    const resp = await fetch(`${process.env.ETA_SERVICE_URL.replace(/\/+$/, '')}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(features),
      signal: AbortSignal.timeout(ML_TIMEOUT_MS),
    });
    return resp.ok ? Number((await resp.json()).predicted_minutes) : null;
  } catch {
    return null;
  }
}

// 2. the model in the database. null = not trained yet.
async function fromDatabase(f) {
  const [row] = await query('SELECT predict_eta($1, $2, $3, $4, $5, $6, $7) AS minutes',
    [f.distance_km, f.hour, f.day_of_week, f.is_weekend, f.avg_prep_minutes, f.items_count, f.current_load]);
  return row.minutes;
}

// Returns { minutes, source: 'ml' | 'fallback', features }. Both models are 'ml'.
async function estimate(features) {
  for (const predict of [fromService, fromDatabase]) {
    const minutes = await predict(features);
    if (Number.isFinite(minutes) && minutes > 0) {
      return { minutes: Math.round(minutes), source: 'ml', features };
    }
  }
  return { minutes: fallbackMinutes(features), source: 'fallback', features };
}

module.exports = { buildFeatures, estimate, fallbackMinutes };
