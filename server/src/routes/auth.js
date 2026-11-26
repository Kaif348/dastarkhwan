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
  // Pakistani mobile number, stored as 03XX-XXXXXXX (the schema CHECK uses the same
  // pattern). "03214567890" without the dash is accepted and normalised.
  const phone = String(b.phone).trim().replace(/^(03\d{2})(\d{7})$/, '$1-$2');
  if (!/^03\d{2}-\d{7}$/.test(phone)) throw new HttpError(400, 'Phone must be a Pakistani mobile number like 0321-4567890');
  const email = String(b.email).trim().toLowerCase();

  const [exists] = await query('SELECT 1 AS x FROM users WHERE email = ?', [email]);
  if (exists) throw new HttpError(409, 'Email is already registered');

  const hash = await bcrypt.hash(String(b.password), BCRYPT_ROUNDS);

  // user + address must both be created, or neither: one transaction.
  const user = await withConnection(async (conn) => {
    await conn.beginTransaction();
    try {
      const [u] = await conn.query(
        `INSERT INTO users (full_name, email, phone, password_hash, role) VALUES (?, ?, ?, ?, 'customer')`,
        [b.full_name, email, phone, hash]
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
        [u.insertId, b.address.line1, b.address.area, lat, lng]
      );
      await conn.commit();
      return { user_id: u.insertId, email, role: 'customer', customer_id: u.insertId, restaurant_id: null, rider_id: null };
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
    'SELECT user_id, email, password_hash, role, restaurant_id, rider_id FROM users WHERE email = ?',
    [String(req.body.email).trim().toLowerCase()]
  );
  // Same message for "no such user", "no login" (generated customers have no
  // password_hash) and "wrong password": don't reveal which emails exist.
  const ok = user && user.password_hash && (await bcrypt.compare(String(req.body.password), user.password_hash));
  if (!ok) throw new HttpError(401, 'Wrong email or password');
  delete user.password_hash;
  user.customer_id = user.role === 'customer' ? user.user_id : null;
  res.json({ token: signToken(user), user });
});

// GET /api/me  -> the logged-in user plus a display name for their role
router.get('/me', authenticate, async (req, res) => {
  const [me] = await query(
    `SELECT u.user_id, u.email, u.role,
            IF(u.role = 'customer', u.user_id, NULL) AS customer_id, u.restaurant_id, u.rider_id,
            CASE u.role WHEN 'owner' THEN r.name WHEN 'rider' THEN rd.full_name ELSE u.full_name END AS display_name
       FROM users u
       LEFT JOIN restaurants r  ON r.restaurant_id = u.restaurant_id
       LEFT JOIN riders      rd ON rd.rider_id     = u.rider_id
      WHERE u.user_id = ?`,
    [req.user.user_id]
  );
  if (!me) throw new HttpError(404, 'User not found');
  res.json(me);
});

module.exports = router;
