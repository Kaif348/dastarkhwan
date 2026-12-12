// Checks that the database behind DATABASE_URL is complete and working.
//   npm run db:verify
// Nothing is changed: the test order is placed inside a transaction that is rolled back.
const { connect } = require('./lib');

const TABLES = ['restaurants', 'riders', 'users', 'addresses', 'cuisine', 'restaurant_cuisine', 'menu_category', 'menu_items',
  'promotions', 'orders', 'promo_redemption', 'order_items', 'order_status_history', 'payments', 'reviews', 'item_association'];
const FUNCTIONS = ['fn_distance_km', 'fn_is_open', 'check_promo', 'place_order', 'assign_rider', 'refresh_restaurant_rating', 'predict_eta'];
const TRIGGERS = ['trg_orders_ai', 'trg_orders_bu', 'trg_orders_au', 'trg_reviews_bi', 'trg_reviews_ai', 'trg_reviews_au', 'trg_reviews_ad'];
const VIEWS = ['v_restaurant_cuisines', 'v_restaurant_menu', 'v_active_orders', 'v_daily_sales', 'v_hourly_orders', 'v_top_items',
  'v_restaurant_performance', 'v_kpi_summary', 'v_delivery_accuracy'];
const ROLES = ['customer_role', 'owner_role', 'rider_role', 'admin_role'];

let failed = 0;
function check(label, ok, detail = '') {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail !== '' ? `  -> ${detail}` : ''}`);
}

async function main() {
  const client = await connect();
  const one = async (sql, args) => (await client.query(sql, args)).rows[0];
  // All names that a catalog query returns, compared with the list we expect.
  async function exist(kind, expected, sql) {
    const found = new Set((await client.query(sql)).rows.map((r) => r.name));
    const missing = expected.filter((n) => !found.has(n));
    check(`${kind}: all ${expected.length} exist`, missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : '');
    return missing.length === 0;
  }

  try {
    console.log(`${(await one('SELECT version() AS v')).v.split(' on ')[0]}\n`);
    const tablesOk = await exist('tables', [...TABLES, 'eta_model_coefficients'], "SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public'");
    await exist('functions', FUNCTIONS, "SELECT proname AS name FROM pg_proc WHERE pronamespace = 'public'::regnamespace");
    await exist('triggers', TRIGGERS, 'SELECT tgname AS name FROM pg_trigger WHERE NOT tgisinternal');
    await exist('views', VIEWS, "SELECT viewname AS name FROM pg_views WHERE schemaname = 'public'");
    await exist('roles', ROLES, 'SELECT rolname AS name FROM pg_roles');
    if (!tablesOk) throw new Error('tables are missing: run npm run db:reset');

    console.log('\nRow counts');
    for (const t of TABLES) {
      const { n } = await one(`SELECT COUNT(*) AS n FROM ${t}`);     // names come from the list above
      check(`  ${t.padEnd(22)}`, Number(n) > 0, Number(n).toLocaleString('en-US'));
    }
    const { size } = await one('SELECT pg_size_pretty(pg_database_size(current_database())) AS size');
    console.log(`      database size: ${size}\n`);

    const demo = await one("SELECT COUNT(*) AS n FROM users WHERE email IN ('customer@demo.test', 'owner@demo.test', 'rider@demo.test', 'admin@demo.test')");
    check('4 demo logins', Number(demo.n) === 4);
    const eta = await one('SELECT predict_eta(5.0, 20, 5, 1, 18, 3, 2) AS minutes');
    check('predict_eta (5 km, Saturday 20:00)', Number(eta.minutes) > 10 && Number(eta.minutes) < 120, `${eta.minutes} min`);

    // A real order through place_order and assign_rider, then ROLLBACK.
    await client.query('BEGIN');
    try {
      const a = await one(`SELECT a.address_id, a.customer_id FROM addresses a JOIN users u ON u.user_id = a.customer_id
                            WHERE u.email = 'customer@demo.test' ORDER BY a.is_default DESC LIMIT 1`);
      const r = await one(`SELECT r.restaurant_id, r.min_order, m.item_id, m.price
                             FROM restaurants r JOIN menu_items m USING (restaurant_id)
                            WHERE r.is_active AND m.is_available ORDER BY r.rating_count DESC, m.price DESC LIMIT 1`);
      // opens = closes means "open 24 hours", so this works at any time of day
      await client.query('UPDATE restaurants SET opens_at = $2, closes_at = $2 WHERE restaurant_id = $1', [r.restaurant_id, '00:00']);
      const qty = Math.min(20, Math.max(1, Math.ceil(Number(r.min_order) / Number(r.price))));
      const { id } = await one('SELECT place_order($1, $2, $3, $4, NULL, $5) AS id',
        [a.customer_id, r.restaurant_id, a.address_id, JSON.stringify([{ item_id: r.item_id, qty }]), 'cash']);
      const o = await one(`SELECT o.status, o.total, (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.order_id) AS items,
                                  (SELECT COUNT(*) FROM payments p WHERE p.order_id = o.order_id) AS payments,
                                  (SELECT COUNT(*) FROM order_status_history h WHERE h.order_id = o.order_id) AS history
                             FROM orders o WHERE o.order_id = $1`, [id]);
      check('place_order writes order, item, payment and history', o.status === 'placed' && [o.items, o.payments, o.history].every((n) => Number(n) === 1), `total Rs ${Number(o.total)}`);
      await client.query("UPDATE orders SET status = 'accepted' WHERE order_id = $1", [id]);
      const { rider } = await one('SELECT assign_rider($1) AS rider', [id]);
      check('assign_rider finds a rider', rider !== null, `rider ${rider}`);
      await client.query('SAVEPOINT s');
      const err = await client.query("UPDATE orders SET status = 'delivered' WHERE order_id = $1", [id]).then(() => null, (e) => e.message);
      await client.query('ROLLBACK TO s');
      check('trigger rejects an illegal status change', /Illegal status change/.test(err || ''), err);
    } finally {
      await client.query('ROLLBACK');
    }
    console.log('      (test order rolled back)');
  } finally {
    await client.end();
  }
  console.log(`\nDATABASE CHECK: ${failed ? `FAIL (${failed} failed)` : 'PASS'}`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => { console.error(`\nDATABASE CHECK: FAIL: ${err.message}`); process.exit(1); });
