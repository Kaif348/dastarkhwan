// /api/owner/... : restaurant owners manage incoming orders and their menu.
// Every query is scoped to req.user.restaurant_id (from the signed token), so
// an owner can never touch another restaurant's data.
const express = require('express');
const { query } = require('../db');
const { HttpError, requireFields, toId, isStillReferenced } = require('../errors');
const { authenticate, requireRole } = require('../middleware/auth');
const { tryAssignRider, setStatus } = require('../services/orderFlow');
const { loadOrder } = require('./orders');

const router = express.Router();
router.use(authenticate, requireRole('owner'));

const ACTIVE = ['placed', 'accepted', 'preparing', 'ready', 'picked_up'];

// GET /api/owner/orders?scope=active|all
router.get('/orders', async (req, res) => {
  const all = req.query.scope === 'all';
  const rows = await query(
    `SELECT o.order_id, o.status, o.total, o.placed_at, o.rider_id, rd.full_name AS rider_name,
            o.estimated_minutes, o.predicted_minutes,
            c.full_name AS customer_name, a.area AS address_area,
            (SELECT STRING_AGG(oi.quantity || 'x ' || m.name, ', ' ORDER BY m.name)
               FROM order_items oi JOIN menu_items m ON m.item_id = oi.item_id
              WHERE oi.order_id = o.order_id) AS items_summary
       FROM orders o
       JOIN users c ON c.user_id = o.customer_id
       JOIN addresses a ON a.address_id = o.address_id
       LEFT JOIN riders rd ON rd.rider_id = o.rider_id
      WHERE o.restaurant_id = $1
        AND ($2 OR o.status = ANY ($3::order_status[]))
      ORDER BY o.placed_at DESC
      LIMIT 100`,
    [req.user.restaurant_id, all, ACTIVE]
  );
  res.json(rows);
});

// PATCH /api/owner/orders/:id/status  body: { status: accepted|preparing|ready|cancelled }
// The status words are the database ENUM values, so the API passes them straight through.
const OWNER_STATUSES = ['accepted', 'preparing', 'ready', 'cancelled'];

router.patch('/orders/:id/status', async (req, res) => {
  const id = toId(req.params.id);
  requireFields(req.body, ['status']);
  const status = req.body.status;
  if (!OWNER_STATUSES.includes(status)) throw new HttpError(400, 'status must be accepted, preparing, ready or cancelled');

  const [order] = await query('SELECT order_id, rider_id FROM orders WHERE order_id = $1 AND restaurant_id = $2',
    [id, req.user.restaurant_id]);
  if (!order) throw new HttpError(404, 'Order not found');

  await setStatus(id, status);                     // trigger validates the transition

  // Accepted (or later) and still no rider -> try to assign one now.
  let rider = { rider_id: order.rider_id, note: null };
  if (['accepted', 'preparing', 'ready'].includes(status) && order.rider_id === null) {
    rider = await tryAssignRider(id);
  }
  const updated = await loadOrder(id);
  res.json({ order: updated, rider_assigned: updated.rider_id !== null, note: rider.note });
});

// ---- menu items CRUD -------------------------------------------------------
// The API speaks category NAMES ('main', 'side', ...); the table stores
// category_id (FK to the menu_category lookup table). categoryId() translates.
async function categoryId(name) {
  const [row] = await query('SELECT category_id FROM menu_category WHERE name = $1', [name]);
  if (!row) {
    const all = await query('SELECT name FROM menu_category ORDER BY sort_order');
    throw new HttpError(400, `category must be one of ${all.map((c) => c.name).join(', ')}`);
  }
  return row.category_id;
}

function validateItem(b, partial = false) {
  if (!partial) requireFields(b, ['name', 'category', 'price']);
  // Prices are whole Pakistani rupees (the schema CHECK enforces it too).
  if (b.price !== undefined && !(Number.isInteger(Number(b.price)) && Number(b.price) > 0)) {
    throw new HttpError(400, 'price must be a whole number of rupees > 0 (e.g. 450)');
  }
}

const ITEM_SELECT = `SELECT m.item_id, m.name, mc.name AS category, m.price, m.is_available
                       FROM menu_items m JOIN menu_category mc ON mc.category_id = m.category_id`;

// GET /api/owner/menu-items
router.get('/menu-items', async (req, res) => {
  const rows = await query(`${ITEM_SELECT} WHERE m.restaurant_id = $1 ORDER BY mc.sort_order, m.name`,
    [req.user.restaurant_id]);
  res.json(rows);
});

// POST /api/owner/menu-items  body: { name, category, price, is_available? }
router.post('/menu-items', async (req, res) => {
  validateItem(req.body);
  const catId = await categoryId(req.body.category);
  const [item] = await query(
    'INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available) VALUES ($1, $2, $3, $4, $5) RETURNING item_id',
    [req.user.restaurant_id, req.body.name, catId, Number(req.body.price), req.body.is_available !== false]
  );
  res.status(201).json({ item_id: item.item_id, ...req.body });
});

// PUT /api/owner/menu-items/:id  body: any of { name, category, price, is_available }
// COALESCE($1, col) keeps the old value for fields not sent.
router.put('/menu-items/:id', async (req, res) => {
  const id = toId(req.params.id);
  validateItem(req.body, true);
  const b = req.body;
  const catId = b.category === undefined ? null : await categoryId(b.category);
  const updated = await query(
    `UPDATE menu_items
        SET name = COALESCE($1, name), category_id = COALESCE($2, category_id),
            price = COALESCE($3, price), is_available = COALESCE($4, is_available)
      WHERE item_id = $5 AND restaurant_id = $6
      RETURNING item_id`,
    [b.name ?? null, catId, b.price ?? null,
     b.is_available === undefined ? null : Boolean(b.is_available), id, req.user.restaurant_id]
  );
  if (updated.length === 0) throw new HttpError(404, 'Menu item not found');
  const [item] = await query(`${ITEM_SELECT} WHERE m.item_id = $1`, [id]);
  res.json(item);
});

// DELETE /api/owner/menu-items/:id
// Items that appear in past orders cannot be deleted (FK from order_items):
// the error handler turns that into 409, and the owner should mark it unavailable.
router.delete('/menu-items/:id', async (req, res) => {
  const id = toId(req.params.id);
  try {
    const deleted = await query('DELETE FROM menu_items WHERE item_id = $1 AND restaurant_id = $2 RETURNING item_id',
      [id, req.user.restaurant_id]);
    if (deleted.length === 0) throw new HttpError(404, 'Menu item not found');
  } catch (err) {
    if (isStillReferenced(err)) {
      throw new HttpError(409, 'Item appears in past orders; mark it unavailable instead');
    }
    throw err;
  }
  res.status(204).end();
});

module.exports = router;
