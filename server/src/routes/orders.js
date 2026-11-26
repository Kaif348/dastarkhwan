// /api/orders ... (customer side, plus shared order detail)
const express = require('express');
const { query, withConnection } = require('../db');
const { HttpError, requireFields, toId } = require('../errors');
const { authenticate, requireRole } = require('../middleware/auth');
const eta = require('../services/eta');

const router = express.Router();
router.use(authenticate);

// Load one order with items, status history, restaurant and rider names.
async function loadOrder(orderId) {
  const [order] = await query(
    `SELECT o.*, r.name AS restaurant_name, r.area AS restaurant_area,
            rd.full_name AS rider_name, rd.phone AS rider_phone,
            a.line1 AS address_line1, a.area AS address_area,
            p.code AS promo_code, pay.method AS payment_method, pay.status AS payment_status,
            rv.rating AS review_rating, rv.comment AS review_comment
       FROM orders o
       JOIN restaurants r   ON r.restaurant_id = o.restaurant_id
       JOIN addresses a     ON a.address_id = o.address_id
       LEFT JOIN riders rd  ON rd.rider_id = o.rider_id
       LEFT JOIN promo_redemption pr ON pr.order_id = o.order_id      -- 0 or 1 row per order
       LEFT JOIN promotions p ON p.promo_id = pr.promo_id
       LEFT JOIN payments pay ON pay.order_id = o.order_id
       LEFT JOIN reviews rv ON rv.order_id = o.order_id
      WHERE o.order_id = ?`,
    [orderId]
  );
  if (!order) return null;
  order.items = await query(
    `SELECT oi.item_id, m.name, oi.quantity, oi.unit_price, oi.quantity * oi.unit_price AS line_total
       FROM order_items oi JOIN menu_items m ON m.item_id = oi.item_id
      WHERE oi.order_id = ? ORDER BY m.name`,
    [orderId]
  );
  order.history = await query(
    `SELECT old_status, new_status, changed_at FROM order_status_history
      WHERE order_id = ? ORDER BY changed_at, history_id`,
    [orderId]
  );
  return order;
}

// May this user see this order? (customer who placed it, its restaurant's
// owner, its rider, or an admin)
function canSee(user, order) {
  return (
    user.role === 'admin' ||
    (user.role === 'customer' && user.customer_id === order.customer_id) ||
    (user.role === 'owner' && user.restaurant_id === order.restaurant_id) ||
    (user.role === 'rider' && user.rider_id === order.rider_id)
  );
}

// POST /api/orders
// body: { restaurant_id, address_id, items: [{item_id, qty}], promo_code?, payment_method }
router.post('/', requireRole('customer'), async (req, res) => {
  const b = req.body;
  requireFields(b, ['restaurant_id', 'address_id', 'items', 'payment_method']);
  if (!Array.isArray(b.items) || b.items.length === 0) throw new HttpError(400, 'items must be a non-empty array');

  // 1. All validation + the atomic insert happen in the stored procedure.
  //    CALL and SELECT @oid must use the SAME connection (session variable).
  const orderId = await withConnection(async (conn) => {
    await conn.query('CALL place_order(?, ?, ?, ?, ?, ?, @oid)', [
      req.user.customer_id, b.restaurant_id, b.address_id,
      JSON.stringify(b.items), b.promo_code || null, b.payment_method,
    ]);
    const [[row]] = await conn.query('SELECT @oid AS order_id');
    return row.order_id;
  });

  // 2. Predict the delivery time (ML, or formula fallback) and store it.
  const [o] = await query(
    `SELECT o.restaurant_id, o.distance_km, SUM(oi.quantity) AS items_count
       FROM orders o JOIN order_items oi ON oi.order_id = o.order_id
      WHERE o.order_id = ? GROUP BY o.order_id`,
    [orderId]
  );
  const features = await eta.buildFeatures(o.restaurant_id, o.distance_km, o.items_count, new Date(), orderId);
  const est = await eta.estimate(features);
  await query('UPDATE orders SET predicted_minutes = ? WHERE order_id = ?', [est.minutes, orderId]);

  const order = await loadOrder(orderId);
  res.status(201).json({ ...order, eta_source: est.source });
});

// GET /api/orders/mine -> the customer's orders, newest first
router.get('/mine', requireRole('customer'), async (req, res) => {
  const rows = await query(
    `SELECT o.order_id, o.status, o.total, o.placed_at, o.delivered_at,
            o.estimated_minutes, o.predicted_minutes, o.actual_minutes,
            r.name AS restaurant_name,
            (SELECT COUNT(*) FROM reviews rv WHERE rv.order_id = o.order_id) AS reviewed
       FROM orders o JOIN restaurants r ON r.restaurant_id = o.restaurant_id
      WHERE o.customer_id = ?
      ORDER BY o.placed_at DESC
      LIMIT 50`,
    [req.user.customer_id]
  );
  res.json(rows.map((r) => ({ ...r, reviewed: r.reviewed > 0 })));
});

// GET /api/orders/:id -> order detail with status history
router.get('/:id', async (req, res) => {
  const order = await loadOrder(toId(req.params.id));
  if (!order || !canSee(req.user, order)) throw new HttpError(404, 'Order not found');
  res.json(order);
});

// POST /api/orders/:id/review  body: { rating (1-5), comment? }
// The BEFORE INSERT trigger rejects reviews of undelivered orders;
// the AFTER INSERT trigger updates the restaurant's rating_avg.
router.post('/:id/review', requireRole('customer'), async (req, res) => {
  const id = toId(req.params.id);
  requireFields(req.body, ['rating']);
  const rating = Number(req.body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'rating must be 1-5');
  const [own] = await query('SELECT 1 AS x FROM orders WHERE order_id = ? AND customer_id = ?', [id, req.user.customer_id]);
  if (!own) throw new HttpError(404, 'Order not found');
  try {
    await query('INSERT INTO reviews (order_id, rating, comment) VALUES (?, ?, ?)', [id, rating, req.body.comment || null]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'This order has already been reviewed');
    throw err;
  }
  res.status(201).json({ order_id: id, rating, comment: req.body.comment || null });
});

module.exports = { router, loadOrder };
