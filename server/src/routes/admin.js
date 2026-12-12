// /api/admin/... : reports (read from the views in db/postgres/views.sql) + promo CRUD.
const express = require('express');
const { query } = require('../db');
const { HttpError, requireFields, toId, isStillReferenced } = require('../errors');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(authenticate, requireRole('admin'));

// Clamp a ?limit= / ?days= query value into a safe range.
const intParam = (v, def, max) => Math.min(Math.max(parseInt(v, 10) || def, 1), max);

// GET /api/admin/kpis -> one row of headline numbers
router.get('/kpis', async (req, res) => {
  const [k] = await query('SELECT * FROM v_kpi_summary');
  res.json(k);
});

// GET /api/admin/sales-daily?days=30 -> last N days, oldest first (for a line chart)
router.get('/sales-daily', async (req, res) => {
  const days = intParam(req.query.days, 30, 366);
  const rows = await query(
    'SELECT * FROM (SELECT * FROM v_daily_sales ORDER BY sales_date DESC LIMIT $1) t ORDER BY sales_date', [days]);
  res.json(rows);
});

// GET /api/admin/orders-hourly -> 24 rows
router.get('/orders-hourly', async (req, res) => {
  res.json(await query('SELECT * FROM v_hourly_orders ORDER BY hour_of_day'));
});

// GET /api/admin/top-restaurants?limit=10&area=  (area -> ranking within that area)
router.get('/top-restaurants', async (req, res) => {
  const limit = intParam(req.query.limit, 10, 100);
  const area = req.query.area || null;
  res.json(await query(
    `SELECT * FROM v_restaurant_performance
      WHERE ($1::text IS NULL OR area = $1)
      ORDER BY revenue DESC LIMIT $2`, [area, limit]));
});

// GET /api/admin/top-items?limit=10
router.get('/top-items', async (req, res) => {
  const limit = intParam(req.query.limit, 10, 100);
  res.json(await query('SELECT * FROM v_top_items ORDER BY sales_rank, item_id LIMIT $1', [limit]));
});

// GET /api/admin/delivery-accuracy?days=30 -> actual vs formula vs ML model per day
router.get('/delivery-accuracy', async (req, res) => {
  const days = intParam(req.query.days, 30, 366);
  const rows = await query(
    'SELECT * FROM (SELECT * FROM v_delivery_accuracy ORDER BY sales_date DESC LIMIT $1) t ORDER BY sales_date', [days]);
  const [overall] = await query(
    `SELECT ROUND(AVG(ABS(actual_minutes - estimated_minutes)), 2) AS mae_formula,
            ROUND(AVG(ABS(actual_minutes - predicted_minutes)), 2) AS mae_model,
            COUNT(predicted_minutes) AS orders_with_model
       FROM orders WHERE status = 'delivered' AND predicted_minutes IS NOT NULL`);
  res.json({ overall, daily: rows });
});

// ---- promotions CRUD ---------------------------------------------------------
const PROMO_COLS = 'promo_id, code, restaurant_id, discount_type, discount_value, max_discount, min_order, valid_from, valid_to, usage_limit, times_used, is_active';
const toDt = (v) => (v ? String(v).replace('T', ' ').slice(0, 19) : v);   // accept <input type=datetime-local>
// Dates typed by the admin have no time zone: they are Pakistan time.
const PKT = (param) => `${param}::timestamp AT TIME ZONE 'Asia/Karachi'`;
const nullable = (v) => (v === '' || v === undefined ? null : v);

// Promo amounts are whole rupees (flat value, cap, minimum order) and whole
// percentages, same rule as the schema CHECK, but with a readable message.
function checkWholeRupees(b) {
  for (const f of ['discount_value', 'max_discount', 'min_order']) {
    const v = nullable(b[f]);
    if (v !== null && v !== undefined && !Number.isInteger(Number(v))) {
      throw new HttpError(400, `${f} must be a whole number (rupees or percent)`);
    }
  }
}

router.get('/promos', async (req, res) => {
  const rows = await query(`SELECT ${PROMO_COLS} FROM promotions ORDER BY valid_to DESC, code`);
  res.json(rows);
});

// POST /api/admin/promos  body: { code, discount_type, discount_value, valid_from, valid_to,
//                                 max_discount?, min_order?, usage_limit?, restaurant_id?, is_active? }
// CHECK constraints in the schema reject bad values (e.g. percent > 100, valid_to <= valid_from).
router.post('/promos', async (req, res) => {
  const b = req.body;
  requireFields(b, ['code', 'discount_type', 'discount_value', 'valid_from', 'valid_to']);
  if (!['percent', 'flat'].includes(b.discount_type)) throw new HttpError(400, 'discount_type must be percent or flat');
  checkWholeRupees(b);
  const [created] = await query(
    `INSERT INTO promotions (code, restaurant_id, discount_type, discount_value, max_discount, min_order,
                             valid_from, valid_to, usage_limit, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, ${PKT('$7')}, ${PKT('$8')}, $9, $10)
     RETURNING promo_id`,
    [String(b.code).trim().toUpperCase(), nullable(b.restaurant_id), b.discount_type, Number(b.discount_value),
     nullable(b.max_discount), Number(b.min_order || 0), toDt(b.valid_from), toDt(b.valid_to),
     nullable(b.usage_limit), b.is_active !== false]
  );
  const [p] = await query(`SELECT ${PROMO_COLS} FROM promotions WHERE promo_id = $1`, [created.promo_id]);
  res.status(201).json({ ...p, is_active: Number(p.is_active) });      // 1/0 here, as this endpoint always did
});

// PUT /api/admin/promos/:id  body: any promo fields (missing ones keep their value)
router.put('/promos/:id', async (req, res) => {
  const id = toId(req.params.id);
  const b = req.body;
  checkWholeRupees(b);
  const updated = await query(
    `UPDATE promotions SET
        discount_value = COALESCE($1, discount_value), max_discount = COALESCE($2, max_discount),
        min_order = COALESCE($3, min_order), valid_from = COALESCE(${PKT('$4')}, valid_from),
        valid_to = COALESCE(${PKT('$5')}, valid_to), usage_limit = COALESCE($6, usage_limit),
        is_active = COALESCE($7, is_active)
      WHERE promo_id = $8
      RETURNING promo_id`,
    [nullable(b.discount_value), nullable(b.max_discount), nullable(b.min_order), toDt(nullable(b.valid_from)),
     toDt(nullable(b.valid_to)), nullable(b.usage_limit), b.is_active === undefined ? null : Boolean(b.is_active), id]
  );
  if (updated.length === 0) throw new HttpError(404, 'Promo not found');
  const [p] = await query(`SELECT ${PROMO_COLS} FROM promotions WHERE promo_id = $1`, [id]);
  res.json(p);
});

// DELETE /api/admin/promos/:id  -> 409 if orders used it (deactivate it instead)
router.delete('/promos/:id', async (req, res) => {
  const id = toId(req.params.id);
  try {
    const deleted = await query('DELETE FROM promotions WHERE promo_id = $1 RETURNING promo_id', [id]);
    if (deleted.length === 0) throw new HttpError(404, 'Promo not found');
  } catch (err) {
    if (isStillReferenced(err)) throw new HttpError(409, 'Promo was used by orders; deactivate it instead');
    throw err;
  }
  res.status(204).end();
});

module.exports = router;
