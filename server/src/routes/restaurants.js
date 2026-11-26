// Public browsing: /api/restaurants, /api/restaurants/filters, /api/restaurants/:id
const express = require('express');
const { query } = require('../db');
const { HttpError, toId } = require('../errors');
const { AREA_NAMES, isArea } = require('../areas');

const router = express.Router();

// GET /api/restaurants?area=&cuisine=&search=
// Each filter is optional: "? IS NULL OR col = ?" switches it off when not given.
router.get('/', async (req, res) => {
  const area = req.query.area || null;
  if (area !== null && !isArea(area)) throw new HttpError(400, `Unknown area '${area}'`);
  const cuisine = req.query.cuisine || null;
  const search = req.query.search ? `%${req.query.search}%` : null;
  const rows = await query(
    `SELECT restaurant_id, name, cuisine, area, rating_avg, rating_count, min_order,
            avg_prep_minutes, opens_at, closes_at,
            fn_is_open(opens_at, closes_at, CURTIME()) AS is_open
       FROM restaurants
      WHERE is_active
        AND (? IS NULL OR area = ?)
        AND (? IS NULL OR cuisine = ?)
        AND (? IS NULL OR name LIKE ?)
      ORDER BY is_open DESC, rating_count DESC
      LIMIT 100`,
    [area, area, cuisine, cuisine, search, search]
  );
  res.json(rows.map((r) => ({ ...r, is_open: Boolean(r.is_open) })));
});

// GET /api/restaurants/filters -> areas and cuisines for the filter dropdowns.
// Areas come from the fixed list (data/areas.json), so the dropdown always shows
// the 8 real areas in a stable order; cuisines come from the data.
router.get('/filters', async (req, res) => {
  const cuisines = await query('SELECT DISTINCT cuisine FROM restaurants WHERE is_active ORDER BY cuisine');
  res.json({ areas: AREA_NAMES, cuisines: cuisines.map((r) => r.cuisine) });
});

// GET /api/restaurants/:id -> restaurant + full menu (unavailable items flagged)
router.get('/:id', async (req, res) => {
  const id = toId(req.params.id);
  const [restaurant] = await query(
    `SELECT restaurant_id, name, cuisine, area, rating_avg, rating_count, min_order,
            avg_prep_minutes, opens_at, closes_at, is_active,
            fn_is_open(opens_at, closes_at, CURTIME()) AS is_open
       FROM restaurants WHERE restaurant_id = ?`,
    [id]
  );
  if (!restaurant) throw new HttpError(404, 'Restaurant not found');
  const menu = await query(
    `SELECT item_id, name, category, price, is_available
       FROM menu_items WHERE restaurant_id = ?
      ORDER BY FIELD(category, 'main', 'side', 'drink', 'dessert'), name`,
    [id]
  );
  res.json({
    ...restaurant,
    is_open: Boolean(restaurant.is_open),
    is_active: Boolean(restaurant.is_active),
    menu: menu.map((m) => ({ ...m, is_available: Boolean(m.is_available) })),
  });
});

module.exports = router;
