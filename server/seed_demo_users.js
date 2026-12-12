// Seed the 4 demo logins (password Demo@123). Safe to re-run: upserts by email.
//   npm --workspace server run seed        (also part of npm run db:seed)
//
//   customer@demo.test -> the customer with the most delivered orders (has history);
//                         that generated users row gets this email + a password
//   owner@demo.test    -> owner of the most popular restaurant that is open 24h
//                         (so a demo works at any time of day)
//   rider@demo.test    -> an available rider, moved to that restaurant's location
//                         so assign_rider picks them first (nearest rider)
//   admin@demo.test    -> administrator
const bcrypt = require('bcryptjs');
const { transaction, close } = require('./src/db');
const { CENTRE } = require('./src/areas');

const PASSWORD = 'Demo@123';

async function seed(query) {
  const hash = await bcrypt.hash(PASSWORD, 10);

  // Keep the same demo customer on re-runs; otherwise the generated customer
  // with the most delivered orders. (LIKE needs COLLATE "C": the email column
  // ignores case, and PostgreSQL 17 cannot pattern-match with such a collation.)
  const [existingCustomer] = await query(`SELECT user_id, full_name FROM users WHERE email = 'customer@demo.test'`);
  const [customer] = existingCustomer ? [existingCustomer] : await query(
    `SELECT u.user_id, u.full_name FROM users u JOIN orders o ON o.customer_id = u.user_id
      WHERE u.role = 'customer' AND o.status = 'delivered' AND u.email COLLATE "C" NOT LIKE '%@tests.invalid'
      GROUP BY u.user_id, u.full_name ORDER BY COUNT(*) DESC, u.user_id LIMIT 1`
  );
  await query(`UPDATE users SET email = 'customer@demo.test', password_hash = $1 WHERE user_id = $2`,
    [hash, customer.user_id]);

  // Checkout needs a delivery address ("Deliver to"). Every generated customer has
  // one, but make sure of it here so the demo works after ANY rebuild: if the demo
  // customer has none, add a default Home address in G-11; if they have some but
  // none is marked default, mark the first one.
  const [addr] = await query(
    `SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE is_default) AS defaults, MIN(address_id) AS first_id
       FROM addresses WHERE customer_id = $1`,
    [customer.user_id]);
  if (addr.n === 0) {
    await query(
      `INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
       VALUES ($1, 'Home', 'House 1, Street 1, G-11/2', 'G-11', $2, $3, TRUE)`,
      [customer.user_id, CENTRE['G-11'].lat, CENTRE['G-11'].lng]);
    console.log('demo customer had no address: added a default Home address in G-11');
  } else if (addr.defaults === 0) {
    await query('UPDATE addresses SET is_default = TRUE WHERE address_id = $1', [addr.first_id]);
  }
  const [restaurant] = await query(
    `SELECT r.restaurant_id, r.name, r.lat, r.lng FROM restaurants r JOIN orders o ON o.restaurant_id = r.restaurant_id
      WHERE r.is_active AND r.opens_at = r.closes_at
      GROUP BY r.restaurant_id, r.name, r.lat, r.lng ORDER BY COUNT(*) DESC LIMIT 1`
  );
  // Keep the same rider on re-runs; otherwise pick the first available one.
  const [existingRider] = await query(`SELECT rider_id FROM users WHERE email = 'rider@demo.test'`);
  const [rider] = existingRider
    ? await query('SELECT rider_id, full_name FROM riders WHERE rider_id = $1', [existingRider.rider_id])
    : await query(`SELECT rider_id, full_name FROM riders WHERE status = 'available' AND full_name NOT LIKE 'TST %'
                    ORDER BY rider_id LIMIT 1`);
  await query(
    `UPDATE riders SET lat = $1, lng = $2,
            status = CASE WHEN status = 'offline' THEN 'available' ELSE status END
      WHERE rider_id = $3`,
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
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, password_hash = EXCLUDED.password_hash,
         role = EXCLUDED.role, restaurant_id = EXCLUDED.restaurant_id, rider_id = EXCLUDED.rider_id`,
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
}

transaction(seed)
  .catch((err) => { console.error(err.message); process.exitCode = 1; })
  .finally(close);
