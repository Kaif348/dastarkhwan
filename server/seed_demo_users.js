// Seed the 4 demo logins (password Demo@123). Safe to re-run: upserts by email.
//   node seed_demo_users.js        (from server/)
//
//   customer@demo.test -> the customer with the most delivered orders (has history);
//                         that generated users row gets this email + a password
//   owner@demo.test    -> owner of the most popular restaurant that is open 24h
//                         (so a demo works at any time of day)
//   rider@demo.test    -> an available rider, moved to that restaurant's location
//                         so assign_rider picks them first (nearest rider)
//   admin@demo.test    -> administrator
const bcrypt = require('bcrypt');
const { pool, query } = require('./src/db');
const { CENTRE } = require('./src/areas');

const PASSWORD = 'Demo@123';

async function main() {
  const hash = await bcrypt.hash(PASSWORD, 10);

  // Keep the same demo customer on re-runs; otherwise the generated customer
  // with the most delivered orders.
  const [existingCustomer] = await query(`SELECT user_id, full_name FROM users WHERE email = 'customer@demo.test'`);
  const [customer] = existingCustomer ? [existingCustomer] : await query(
    `SELECT u.user_id, u.full_name FROM users u JOIN orders o ON o.customer_id = u.user_id
      WHERE u.role = 'customer' AND o.status = 'delivered' AND u.email NOT LIKE '%@tests.invalid'
      GROUP BY u.user_id, u.full_name ORDER BY COUNT(*) DESC, u.user_id LIMIT 1`
  );
  await query(`UPDATE users SET email = 'customer@demo.test', password_hash = ? WHERE user_id = ?`,
    [hash, customer.user_id]);

  // Checkout needs a delivery address ("Deliver to"). Every generated customer has
  // one, but make sure of it here so the demo works after ANY rebuild: if the demo
  // customer has none, add a default Home address in G-11; if they have some but
  // none is marked default, mark the first one.
  const [addr] = await query(
    'SELECT COUNT(*) AS n, SUM(is_default) AS defaults, MIN(address_id) AS first_id FROM addresses WHERE customer_id = ?',
    [customer.user_id]);
  if (Number(addr.n) === 0) {
    await query(
      `INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
       VALUES (?, 'Home', 'House 1, Street 1, G-11/2', 'G-11', ?, ?, TRUE)`,
      [customer.user_id, CENTRE['G-11'].lat, CENTRE['G-11'].lng]);
    console.log('demo customer had no address: added a default Home address in G-11');
  } else if (Number(addr.defaults) === 0) {
    await query('UPDATE addresses SET is_default = TRUE WHERE address_id = ?', [addr.first_id]);
  }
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

  // Staff logins: upsert by email (users.email is UNIQUE).
  const staff = [
    ['owner@demo.test', 'owner', `Owner of ${restaurant.name}`, restaurant.restaurant_id, null],
    ['rider@demo.test', 'rider', rider.full_name, null, rider.rider_id],
    ['admin@demo.test', 'admin', 'Administrator', null, null],
  ];
  for (const [email, role, fullName, restaurantId, riderId] of staff) {
    await query(
      `INSERT INTO users (full_name, email, password_hash, role, restaurant_id, rider_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE full_name = VALUES(full_name), password_hash = VALUES(password_hash),
         role = VALUES(role), restaurant_id = VALUES(restaurant_id), rider_id = VALUES(rider_id)`,
      [fullName, email, hash, role, restaurantId, riderId]
    );
  }
  console.log(`Demo logins (password ${PASSWORD}):`);
  console.table([
    { email: 'customer@demo.test', role: 'customer', linked_to: customer.full_name, id: customer.user_id },
    { email: 'owner@demo.test', role: 'owner', linked_to: restaurant.name, id: restaurant.restaurant_id },
    { email: 'rider@demo.test', role: 'rider', linked_to: rider.full_name, id: rider.rider_id },
    { email: 'admin@demo.test', role: 'admin', linked_to: 'Administrator', id: '-' },
  ]);
  await pool.end();
}

main().catch(async (err) => {
  console.error(err);
  await pool.end();
  process.exit(1);
});
