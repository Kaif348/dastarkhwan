// /api/auth/register, /api/auth/login, /api/me
const express = require('express');
const bcrypt = require('bcrypt');
const { query, withConnection } = require('../db');
const { HttpError, requireFields } = require('../errors');
const { signToken, authenticate } = require('../middleware/auth');
const { AREA_NAMES, CENTRE, isArea, inBounds } = require('../areas');

const router = express.Router();
const BCRYPT_ROUNDS = 10;

// POST /api/auth/register  -> new CUSTOMER account (other roles are seeded by admins)
// body: { full_name, email, phone, password, address: { line1, area, lat?, lng? } }
router.post('/auth/register', async (req, res) => {
  const b = req.body;
  requireFields(b, ['full_name', 'email', 'phone', 'password', 'address']);
  requireFields(b.address, ['line1', 'area']);
  if (!isArea(b.address.area)) throw new HttpError(400, `area must be one of: ${AREA_NAMES.join(', ')}`);
  if (String(b.password).length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
  const email = String(b.email).trim().toLowerCase();

  const [exists] = await query('SELECT 1 AS x FROM users WHERE email = ?', [email]);
  if (exists) throw new HttpError(409, 'Email is already registered');

  const hash = await bcrypt.hash(String(b.password), BCRYPT_ROUNDS);

  // customer + address + user must all be created, or none: one transaction.
  const user = await withConnection(async (conn) => {
    await conn.beginTransaction();
    try {
      const [c] = await conn.query(
        'INSERT INTO customers (full_name, email, phone) VALUES (?, ?, ?)',
        [b.full_name, email, b.phone]
      );
      // No map in this project: if lat/lng are not given, use the area's real
      // centre from data/areas.json. Given coordinates must be inside the service box.
      let { lat, lng } = b.address;
      if (lat == null || lng == null) {
        ({ lat, lng } = CENTRE[b.address.area]);
      } else if (!inBounds(Number(lat), Number(lng))) {
        throw new HttpError(400, 'Address is outside the delivery area (Islamabad / Rawalpindi)');
      }
      await conn.query(
        `INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
         VALUES (?, 'Home', ?, ?, ?, ?, TRUE)`,
        [c.insertId, b.address.line1, b.address.area, lat, lng]
      );
      const [u] = await conn.query(
        `INSERT INTO users (email, password_hash, role, customer_id) VALUES (?, ?, 'customer', ?)`,
        [email, hash, c.insertId]
      );
      await conn.commit();
      return { user_id: u.insertId, email, role: 'customer', customer_id: c.insertId, restaurant_id: null, rider_id: null };
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  });
  res.status(201).json({ token: signToken(user), user });
});

// POST /api/auth/login  body: { email, password }
router.post('/auth/login', async (req, res) => {
  requireFields(req.body, ['email', 'password']);
  const [user] = await query(
    'SELECT user_id, email, password_hash, role, customer_id, restaurant_id, rider_id FROM users WHERE email = ?',
    [String(req.body.email).trim().toLowerCase()]
  );
  // Same message for "no such user" and "wrong password": don't reveal which emails exist.
  const ok = user && (await bcrypt.compare(String(req.body.password), user.password_hash));
  if (!ok) throw new HttpError(401, 'Wrong email or password');
  delete user.password_hash;
  res.json({ token: signToken(user), user });
});

// GET /api/me  -> the logged-in user plus a display name for their role
router.get('/me', authenticate, async (req, res) => {
  const [me] = await query(
    `SELECT u.user_id, u.email, u.role, u.customer_id, u.restaurant_id, u.rider_id,
            COALESCE(c.full_name, r.name, rd.full_name, 'Administrator') AS display_name
       FROM users u
       LEFT JOIN customers   c  ON c.customer_id   = u.customer_id
       LEFT JOIN restaurants r  ON r.restaurant_id = u.restaurant_id
       LEFT JOIN riders      rd ON rd.rider_id     = u.rider_id
      WHERE u.user_id = ?`,
    [req.user.user_id]
  );
  if (!me) throw new HttpError(404, 'User not found');
  res.json(me);
});

module.exports = router;
