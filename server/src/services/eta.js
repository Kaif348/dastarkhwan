// Delivery-time estimate.
// 1. Build the model's features from the database.
// 2. Ask the ML service (ml/eta_service, FastAPI) at ETA_SERVICE_URL.
// 3. On ANY failure (service down, timeout, bad reply) fall back to the formula
//    avg_prep_minutes + 4 * distance_km, so ordering never breaks.
const { query } = require('../db');

const ML_TIMEOUT_MS = 1500;

// Features exactly as ml/train_eta.py defines them.
// current_load = OTHER orders at this restaurant in the last 30 minutes
// (excludeOrderId: when called right after placing an order, don't count it).
async function buildFeatures(restaurantId, distanceKm, itemsCount, when = new Date(), excludeOrderId = 0) {
  const [r] = await query(
    `SELECT avg_prep_minutes,
            (SELECT COUNT(*) FROM orders o
              WHERE o.restaurant_id = r.restaurant_id
                AND o.order_id <> ?
                AND o.placed_at >= NOW() - INTERVAL 30 MINUTE) AS current_load
       FROM restaurants r WHERE r.restaurant_id = ?`,
    [excludeOrderId, restaurantId]
  );
  if (!r) return null;
  const dayOfWeek = (when.getDay() + 6) % 7;          // Monday = 0 ... Sunday = 6 (pandas convention)
  return {
    distance_km: Number(distanceKm),
    hour: when.getHours(),
    day_of_week: dayOfWeek,
    is_weekend: dayOfWeek >= 5 ? 1 : 0,
    avg_prep_minutes: Number(r.avg_prep_minutes),
    items_count: Number(itemsCount) || 1,
    current_load: Number(r.current_load),
  };
}

function fallbackMinutes(features) {
  return Math.round(features.avg_prep_minutes + 4 * features.distance_km);
}

// Returns { minutes, source: 'ml' | 'fallback', features }.
async function estimate(features) {
  const url = process.env.ETA_SERVICE_URL;
  if (url) {
    try {
      const resp = await fetch(`${url}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(features),
        signal: AbortSignal.timeout(ML_TIMEOUT_MS),
      });
      if (resp.ok) {
        const data = await resp.json();
        const minutes = Number(data.predicted_minutes);
        if (Number.isFinite(minutes) && minutes > 0) {
          return { minutes: Math.round(minutes), source: 'ml', features };
        }
      }
    } catch {
      // service unreachable or too slow -> fall through to the formula
    }
  }
  return { minutes: fallbackMinutes(features), source: 'fallback', features };
}

module.exports = { buildFeatures, estimate, fallbackMinutes };
