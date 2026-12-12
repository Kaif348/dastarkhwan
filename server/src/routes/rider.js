// /api/rider/... : riders see their jobs and move them along.
const express = require('express');
const { query } = require('../db');
const { HttpError, requireFields, toId } = require('../errors');
const { authenticate, requireRole } = require('../middleware/auth');
const { setStatus } = require('../services/orderFlow');
const { loadOrder } = require('./orders');
const { inBounds } = require('../areas');

const router = express.Router();
router.use(authenticate, requireRole('rider'));

// GET /api/rider/jobs -> active jobs first, then the 10 most recent finished ones
router.get('/jobs', async (req, res) => {
  const sel = `SELECT o.order_id, o.status, o.placed_at, o.delivered_at, o.distance_km, o.total,
                      r.name AS restaurant_name, r.area AS restaurant_area,
                      c.full_name AS customer_name, a.line1 AS address_line1, a.area AS address_area,
                      pay.method AS payment_method, pay.status AS payment_status
                 FROM orders o
                 JOIN restaurants r ON r.restaurant_id = o.restaurant_id
                 JOIN users c       ON c.user_id = o.customer_id
                 JOIN addresses a   ON a.address_id = o.address_id
                 LEFT JOIN payments pay ON pay.order_id = o.order_id
                WHERE o.rider_id = $1`;
  const active = await query(`${sel} AND o.status IN ('accepted', 'preparing', 'ready', 'picked_up') ORDER BY o.placed_at`,
    [req.user.rider_id]);
  const recent = await query(`${sel} AND o.status IN ('delivered', 'cancelled') ORDER BY o.placed_at DESC LIMIT 10`,
    [req.user.rider_id]);
  const [me] = await query('SELECT rider_id, full_name, status, lat, lng FROM riders WHERE rider_id = $1', [req.user.rider_id]);
  res.json({ rider: me, active, recent });
});

// PATCH /api/rider/orders/:id/status  body: { status: picked_up | delivered }
// The trigger checks the transition (e.g. only 'ready' -> 'picked_up'),
// stamps delivered_at/actual_minutes, frees the rider and settles cash payments.
router.patch('/orders/:id/status', async (req, res) => {
  const id = toId(req.params.id);
  requireFields(req.body, ['status']);
  if (!['picked_up', 'delivered'].includes(req.body.status)) {
    throw new HttpError(400, 'status must be picked_up or delivered');
  }
  const [own] = await query('SELECT 1 AS x FROM orders WHERE order_id = $1 AND rider_id = $2', [id, req.user.rider_id]);
  if (!own) throw new HttpError(404, 'Order not found');
  await setStatus(id, req.body.status);
  res.json(await loadOrder(id));
});

// PATCH /api/rider/location  body: { lat, lng }
router.patch('/location', async (req, res) => {
  requireFields(req.body, ['lat', 'lng']);
  const lat = Number(req.body.lat);
  const lng = Number(req.body.lng);
  if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) throw new HttpError(400, 'lat/lng out of range');
  if (!inBounds(lat, lng)) throw new HttpError(400, 'Location is outside the delivery area (Islamabad / Rawalpindi)');
  await query('UPDATE riders SET lat = $1, lng = $2 WHERE rider_id = $3', [lat, lng, req.user.rider_id]);
  res.json({ rider_id: req.user.rider_id, lat, lng });
});

module.exports = router;
