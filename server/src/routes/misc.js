// Customer helpers: delivery estimate, recommendations, promo validation, addresses.
const express = require('express');
const { query, withConnection } = require('../db');
const { HttpError, requireFields, toId } = require('../errors');
const { authenticate, requireRole } = require('../middleware/auth');
const eta = require('../services/eta');
const { AREA_NAMES, CENTRE, isArea } = require('../areas');

const router = express.Router();

// POST /api/delivery-estimate  body: { restaurant_id, address_id?, items_count? }
// Without address_id the customer's default address is used.
router.post('/delivery-estimate', authenticate, requireRole('customer'), async (req, res) => {
  requireFields(req.body, ['restaurant_id']);
  const restaurantId = toId(req.body.restaurant_id, 'restaurant_id');
  const addressId = req.body.address_id ? toId(req.body.address_id, 'address_id') : null;

  // Distance restaurant -> address, with the same function place_order uses.
  const [row] = await query(
    `SELECT fn_distance_km(r.lat, r.lng, a.lat, a.lng) AS distance_km
       FROM restaurants r
       JOIN addresses a ON a.customer_id = ?
                       AND (a.address_id = ? OR (? IS NULL AND a.is_default))
      WHERE r.restaurant_id = ?
      LIMIT 1`,
    [req.user.customer_id, addressId, addressId, restaurantId]
  );
  if (!row) throw new HttpError(404, 'Restaurant or address not found');

  const features = await eta.buildFeatures(restaurantId, row.distance_km, req.body.items_count || 1);
  const est = await eta.estimate(features);
  res.json({ minutes: est.minutes, source: est.source, distance_km: row.distance_km, features });
});

// GET /api/recommendations?items=1,2,3  -> "people also ordered"
// Rules come from item_association (mined by ml/fbt.py). Items already in the
// cart and unavailable items are excluded. Empty result -> [].
router.get('/recommendations', async (req, res) => {
  const ids = String(req.query.items || '')
    .split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length === 0) return res.json([]);
  const rows = await query(
    `SELECT m.item_id, m.name, mc.name AS category, m.price,
            MAX(a.confidence) AS confidence, MAX(a.lift) AS lift
       FROM item_association a
       JOIN menu_items m ON m.item_id = a.associated_item_id
       JOIN menu_category mc ON mc.category_id = m.category_id
      WHERE a.item_id IN (?)
        AND a.associated_item_id NOT IN (?)
        AND m.is_available
      GROUP BY m.item_id, m.name, mc.name, m.price
      ORDER BY confidence DESC
      LIMIT 5`,
    [ids, ids]     // mysql2 expands an array into  ?, ?, ?
  );
  res.json(rows);
});

// POST /api/promos/validate  body: { code, restaurant_id, subtotal }
// Uses the same check_promo procedure as place_order, so the rules match exactly.
router.post('/promos/validate', authenticate, requireRole('customer'), async (req, res) => {
  requireFields(req.body, ['code', 'restaurant_id', 'subtotal']);
  const result = await withConnection(async (conn) => {
    await conn.query('CALL check_promo(?, ?, ?, @pid, @disc)', [
      String(req.body.code).trim(), toId(req.body.restaurant_id, 'restaurant_id'), Number(req.body.subtotal),
    ]);
    const [[row]] = await conn.query('SELECT @pid AS promo_id, @disc AS discount');
    return row;
  });
  res.json({ valid: true, code: String(req.body.code).trim(), promo_id: result.promo_id, discount: Number(result.discount) });
});

// GET /api/addresses  -> the logged-in customer's own addresses
router.get('/addresses', authenticate, requireRole('customer'), async (req, res) => {
  const rows = await query(
    `SELECT address_id, label, line1, area, lat, lng, is_default
       FROM addresses WHERE customer_id = ? ORDER BY is_default DESC, address_id`,
    [req.user.customer_id]
  );
  res.json(rows.map((a) => ({ ...a, is_default: Boolean(a.is_default) })));
});

// POST /api/addresses  body: { label?, line1, area, make_default? }
// Adds a delivery address for the logged-in customer (Checkout's "add address").
// Same rules as the address given at registration: a known area, and the area's
// centre as coordinates (no map in this project). Returns the new row (201).
router.post('/addresses', authenticate, requireRole('customer'), async (req, res) => {
  const b = req.body;
  requireFields(b, ['line1', 'area']);
  if (!isArea(b.area)) throw new HttpError(400, `area must be one of: ${AREA_NAMES.join(', ')}`);
  const line1 = String(b.line1).trim();
  if (line1.length < 3 || line1.length > 200) throw new HttpError(400, 'Address line must be 3-200 characters');
  const label = String(b.label || 'Home').trim().slice(0, 30) || 'Home';
  const { lat, lng } = CENTRE[b.area];
  const makeDefault = Boolean(b.make_default);

  // "only one default" is two statements, so they run in one transaction
  const row = await withConnection(async (conn) => {
    await conn.beginTransaction();
    try {
      if (makeDefault) {
        await conn.query('UPDATE addresses SET is_default = FALSE WHERE customer_id = ?', [req.user.customer_id]);
      }
      const [r] = await conn.query(
        `INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [req.user.customer_id, label, line1, b.area, lat, lng, makeDefault]
      );
      await conn.commit();
      return { address_id: r.insertId, label, line1, area: b.area, lat, lng, is_default: makeDefault };
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  });
  res.status(201).json(row);
});

// GET /api/menu-categories -> the menu_category lookup table (public), for dropdowns
router.get('/menu-categories', async (req, res) => {
  res.json(await query('SELECT name, label FROM menu_category ORDER BY sort_order'));
});

module.exports = router;
