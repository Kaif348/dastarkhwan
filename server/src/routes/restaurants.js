// Public browsing: /api/restaurants, /api/restaurants/filters, /api/restaurants/:id
const express = require('express');
const { query } = require('../db');
const { HttpError, toId } = require('../errors');

const router = express.Router();

// GET /api/restaurants?area=&cuisine=&search=
// Each filter is optional: "? IS NULL OR col = ?" switches it off when not given.
router.get('/', async (req, res) => {
  const area = req.query.area || null;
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

// GET /api/restaurants/filters -> distinct areas and cuisines for the filter dropdowns
router.get('/filters', async (req, res) => {
  const areas = await query('SELECT DISTINCT area FROM restaurants WHERE is_active ORDER BY area');
  const cuisines = await query('SELECT DISTINCT cuisine FROM restaurants WHERE is_active ORDER BY cuisine');
  res.json({ areas: areas.map((r) => r.area), cuisines: cuisines.map((r) => r.cuisine) });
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
