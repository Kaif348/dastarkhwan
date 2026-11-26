// Seed the 4 demo logins (password Demo@123). Safe to re-run: upserts by email.
//   node seed_demo_users.js        (from server/)
//
//   customer@demo.test -> the customer with the most delivered orders (has history)
//   owner@demo.test    -> owner of the most popular restaurant that is open 24h
//                         (so a demo works at any time of day)
//   rider@demo.test    -> an available rider, moved to that restaurant's location
//                         so assign_rider picks them first (nearest rider)
//   admin@demo.test    -> administrator
const bcrypt = require('bcrypt');
const { pool, query } = require('./src/db');

const PASSWORD = 'Demo@123';

async function main() {
  const hash = await bcrypt.hash(PASSWORD, 10);

  const [customer] = await query(
    `SELECT c.customer_id, c.full_name FROM customers c JOIN orders o ON o.customer_id = c.customer_id
      WHERE o.status = 'delivered' AND c.email NOT LIKE '%@tests.invalid'
      GROUP BY c.customer_id, c.full_name ORDER BY COUNT(*) DESC, c.customer_id LIMIT 1`
  );
  const [restaurant] = await query(
    `SELECT r.restaurant_id, r.name, r.lat, r.lng FROM restaurants r JOIN orders o ON o.restaurant_id = r.restaurant_id
      WHERE r.is_active AND r.opens_at = r.closes_at
      GROUP BY r.restaurant_id, r.name, r.lat, r.lng ORDER BY COUNT(*) DESC LIMIT 1`
  );
  // Keep the same rider on re-runs; otherwise pick the first available one.
  const [existingRider] = await query(`SELECT rider_id FROM users WHERE email = 'rider@demo.test'`);
  const [rider] = existingRider
    ? await query('SELECT rider_id, full_name FROM riders WHERE rider_id = ?', [existingRider.rider_id])
    : await query(`SELECT rider_id, full_name FROM riders WHERE status = 'available' AND full_name NOT LIKE 'TST %'
                    ORDER BY rider_id LIMIT 1`);
  await query(`UPDATE riders SET lat = ?, lng = ?, status = IF(status = 'offline', 'available', status) WHERE rider_id = ?`,
    [restaurant.lat, restaurant.lng, rider.rider_id]);

  const users = [
    ['customer@demo.test', 'customer', customer.customer_id, null, null, customer.full_name],
    ['owner@demo.test', 'owner', null, restaurant.restaurant_id, null, restaurant.name],
    ['rider@demo.test', 'rider', null, null, rider.rider_id, rider.full_name],
    ['admin@demo.test', 'admin', null, null, null, 'Administrator'],
  ];
  for (const [email, role, customerId, restaurantId, riderId] of users) {
    await query(
      `INSERT INTO users (email, password_hash, role, customer_id, restaurant_id, rider_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), role = VALUES(role),
         customer_id = VALUES(customer_id), restaurant_id = VALUES(restaurant_id), rider_id = VALUES(rider_id)`,
      [email, hash, role, customerId, restaurantId, riderId]
    );
  }
  console.log(`Demo logins (password ${PASSWORD}):`);
  console.table(users.map(([email, role, c, r, rd, name]) => ({ email, role, linked_to: name, id: c || r || rd || '-' })));
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
