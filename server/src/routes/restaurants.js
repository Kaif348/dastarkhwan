// Public browsing: /api/restaurants, /api/restaurants/filters, /api/restaurants/:id
const express = require('express');
const { query } = require('../db');
const { HttpError, toId } = require('../errors');
const { AREA_NAMES, isArea } = require('../areas');

const router = express.Router();

// GET /api/restaurants?area=&cuisine=&search=
// Each filter is optional: "$1 IS NULL OR ..." switches it off when not given
// (::text tells PostgreSQL the type of a parameter that is only compared with NULL).
// cuisine is M:N (restaurant_cuisine), so the filter is an EXISTS: "serves this
// cuisine", primary or not. cuisines = all of them as one string (primary first).
router.get('/', async (req, res) => {
  const area = req.query.area || null;
  if (area !== null && !isArea(area)) throw new HttpError(400, `Unknown area '${area}'`);
  const cuisine = req.query.cuisine || null;
  const search = req.query.search ? `%${req.query.search}%` : null;
  const rows = await query(
    `SELECT r.restaurant_id, r.name, rcs.primary_cuisine AS cuisine, rcs.cuisines, r.area,
            r.rating_avg, r.rating_count, r.min_order, r.avg_prep_minutes, r.opens_at, r.closes_at,
            fn_is_open(r.opens_at, r.closes_at, (now() AT TIME ZONE 'Asia/Karachi')::time) AS is_open
       FROM restaurants r
       JOIN v_restaurant_cuisines rcs ON rcs.restaurant_id = r.restaurant_id
      WHERE r.is_active
        AND ($1::text IS NULL OR r.area = $1)
        AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM restaurant_cuisine rc
                                    JOIN cuisine c ON c.cuisine_id = rc.cuisine_id
                                   WHERE rc.restaurant_id = r.restaurant_id AND c.name = $2))
        AND ($3::text IS NULL OR r.name ILIKE $3)
      ORDER BY is_open DESC, r.rating_count DESC
      LIMIT 100`,
    [area, cuisine, search]
  );
  res.json(rows);
});

// GET /api/restaurants/filters -> areas and cuisines for the filter dropdowns.
// Areas come from the fixed list (data/areas.json), so the dropdown always shows
// the 8 real areas in a stable order; cuisines come from the cuisine lookup table
// (only those some active restaurant actually serves).
router.get('/filters', async (req, res) => {
  const cuisines = await query(
    `SELECT c.name FROM cuisine c
      WHERE EXISTS (SELECT 1 FROM restaurant_cuisine rc JOIN restaurants r ON r.restaurant_id = rc.restaurant_id
                     WHERE rc.cuisine_id = c.cuisine_id AND r.is_active)
      ORDER BY c.name`);
  res.json({ areas: AREA_NAMES, cuisines: cuisines.map((r) => r.name) });
});

// GET /api/restaurants/:id -> restaurant + full menu (unavailable items flagged)
router.get('/:id', async (req, res) => {
  const id = toId(req.params.id);
  const [restaurant] = await query(
    `SELECT r.restaurant_id, r.name, rcs.primary_cuisine AS cuisine, rcs.cuisines, r.area,
            r.rating_avg, r.rating_count, r.min_order, r.avg_prep_minutes, r.opens_at, r.closes_at, r.is_active,
            fn_is_open(r.opens_at, r.closes_at, (now() AT TIME ZONE 'Asia/Karachi')::time) AS is_open
       FROM restaurants r
       LEFT JOIN v_restaurant_cuisines rcs ON rcs.restaurant_id = r.restaurant_id
      WHERE r.restaurant_id = $1`,
    [id]
  );
  if (!restaurant) throw new HttpError(404, 'Restaurant not found');
  const menu = await query(
    `SELECT m.item_id, m.name, mc.name AS category, mc.label AS category_label, m.price, m.is_available
       FROM menu_items m
       JOIN menu_category mc ON mc.category_id = m.category_id
      WHERE m.restaurant_id = $1
      ORDER BY mc.sort_order, m.name`,
    [id]
  );
  res.json({ ...restaurant, menu });
});

module.exports = router;
