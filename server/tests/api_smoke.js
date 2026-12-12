// Smoke test: calls EVERY endpoint at least once (happy path + key error cases).
//   npm --workspace server run test:smoke      (needs the DB and the demo users)
// Everything the test creates is deleted at the end.
const { start, stop, call, check, summary, query } = require('./helpers');

const PW = 'Demo@123';
const created = { orders: [], customers: [], reviewOrder: null, menuItems: [] };

async function login(email) {
  const r = await call(`login ${email}`, 'POST', '/api/auth/login', { body: { email, password: PW } });
  return r.data?.token;
}

async function main() {
  await start();
  console.log('=== health + auth ===');
  await call('health', 'GET', '/api/health');
  await call('wrong password -> 401', 'POST', '/api/auth/login', { body: { email: 'customer@demo.test', password: 'nope' }, expect: 401 });
  const cust = await login('customer@demo.test');
  const owner = await login('owner@demo.test');
  const rider = await login('rider@demo.test');
  const admin = await login('admin@demo.test');
  await call('me (customer)', 'GET', '/api/me', { token: cust, note: (d) => `${d.display_name} / ${d.role}` });
  await call('me without token -> 401', 'GET', '/api/me', { expect: 401 });
  await call('me with bad token -> 401', 'GET', '/api/me', { token: 'abc.def.ghi', expect: 401 });

  const email = `smoke${Date.now()}@tests.invalid`;
  const reg = await call('register new customer', 'POST', '/api/auth/register', {
    body: { full_name: 'Smoke Tester', email, phone: '0321-0000099', password: 'secret1', address: { line1: '9 Smoke Rd', area: 'F-7' } },
    expect: 201, note: (d) => `user ${d.user.user_id}, customer ${d.user.customer_id}`,
  });
  created.customers.push(reg.data?.user?.customer_id);
  const other = reg.data?.token;
  await call('register same email -> 409', 'POST', '/api/auth/register', {
    body: { full_name: 'X', email, phone: '0321-0000098', password: 'secret1', address: { line1: 'x', area: 'F-7' } }, expect: 409 });
  await call('register unknown area -> 400', 'POST', '/api/auth/register', {
    body: { full_name: 'X', email: `x${email}`, phone: '0321-0000097', password: 'secret1', address: { line1: 'x', area: 'Old Town' } }, expect: 400 });
  await call('register outside Islamabad/Rawalpindi -> 400', 'POST', '/api/auth/register', {
    body: { full_name: 'X', email: `y${email}`, phone: '0321-0000096', password: 'secret1', address: { line1: 'x', area: 'F-7', lat: 31.5, lng: 74.3 } }, expect: 400 });
  await call('register non-Pakistani phone -> 400', 'POST', '/api/auth/register', {
    body: { full_name: 'X', email: `z${email}`, phone: '+1-555-000-0099', password: 'secret1', address: { line1: 'x', area: 'F-7' } }, expect: 400 });
  await call('register phone without dash is normalised', 'POST', '/api/auth/register', {
    body: { full_name: 'Smoke Two', email: `w${email}`, phone: '03450000095', password: 'secret1', address: { line1: 'x', area: 'G-9' } },
    expect: 201, note: (d) => `customer ${d.user.customer_id}` }).then((r) => created.customers.push(r.data?.user?.customer_id));
  const [stored] = await query('SELECT phone FROM users WHERE email = $1', [`w${email}`]);
  check('phone stored as 03XX-XXXXXXX', stored?.phone === '0345-0000095', stored?.phone);
  await call('register missing fields -> 400', 'POST', '/api/auth/register', { body: { email: 'a@b.c' }, expect: 400 });

  console.log('\n=== browsing (public) ===');
  const me = (await call('owner me', 'GET', '/api/me', { token: owner })).data;
  const rid = me.restaurant_id;
  const filters = await call('restaurant filters', 'GET', '/api/restaurants/filters', { note: (d) => `${d.areas.length} areas (${d.areas.join(', ')}), ${d.cuisines.length} cuisines` });
  check('exactly the 8 real areas', filters.data.areas.length === 8 && filters.data.areas.includes('F-7') && filters.data.areas.includes('Saddar (Rawalpindi)'));
  await call('filter by unknown area -> 400', 'GET', '/api/restaurants?area=Old%20Town', { expect: 400 });
  await call('list restaurants', 'GET', '/api/restaurants', { note: (d) => `${d.length} restaurants, first: ${d[0].name}` });
  const area = filters.data.areas[0];
  const fl = await call('filter by area + cuisine', 'GET', `/api/restaurants?area=${encodeURIComponent(area)}&cuisine=Pizza`,
    { note: (d) => `${d.length} rows` });
  check('filter really applied', fl.data.every((r) => r.area === area && r.cuisines.split(', ').includes('Pizza')), `${area} / Pizza`);
  // M:N: "Fast Food" is only ever a SECOND cuisine (Burgers, Slice House, Noodle Bar ...),
  // so every match must have another primary cuisine.
  const ff = await call('filter by secondary cuisine (M:N)', 'GET', '/api/restaurants?cuisine=Fast%20Food',
    { note: (d) => `${d.length} rows, e.g. ${d[0]?.name}: ${d[0]?.cuisines}` });
  check('secondary cuisine found via restaurant_cuisine', ff.data.length > 0
    && ff.data.every((r) => r.cuisine !== 'Fast Food' && r.cuisines.includes('Fast Food')));
  await call('menu categories (lookup table)', 'GET', '/api/menu-categories',
    { note: (d) => d.map((c) => `${c.name}=${c.label}`).join(', ') });
  const rest = await call('restaurant detail + menu', 'GET', `/api/restaurants/${rid}`,
    { note: (d) => `${d.name}: ${d.menu.length} items, open=${d.is_open}` });
  // search for the first word of the demo restaurant's name (e.g. "Khan" from "Khan's Grill")
  const term = rest.data.name.split(/['\s]/)[0];
  const sr = await call(`search by name ("${term}")`, 'GET', `/api/restaurants?search=${encodeURIComponent(term)}`, { note: (d) => d.map((r) => r.name).join('; ') });
  check('search results contain the term', sr.data.length > 0 && sr.data.every((r) => r.name.toLowerCase().includes(term.toLowerCase())));
  await call('unknown restaurant -> 404', 'GET', '/api/restaurants/999999', { expect: 404 });
  await call('bad id -> 400', 'GET', '/api/restaurants/abc', { expect: 400 });
  const menu = rest.data.menu.filter((m) => m.is_available);
  const main = menu.find((m) => m.category === 'main');
  const side = menu.find((m) => m.category === 'side');

  console.log('\n=== customer helpers ===');
  const addrs = await call('my addresses', 'GET', '/api/addresses', { token: cust, note: (d) => `${d.length} address(es)` });
  await call('addresses as owner -> 403', 'GET', '/api/addresses', { token: owner, expect: 403 });
  const addressId = addrs.data[0].address_id;
  // add an address (checkout's inline form), as the throwaway smoke customer so cleanup removes it
  await call('add address (make default)', 'POST', '/api/addresses', {
    token: other, expect: 201, body: { label: 'Office', line1: 'Office 4, Plaza 12, Jinnah Avenue', area: 'Blue Area', make_default: true },
    note: (d) => `${d.address_id}: ${d.label}, ${d.area}, default ${d.is_default}` });
  const otherAddrs = await call('their list: new default first', 'GET', '/api/addresses', { token: other,
    note: (d) => d.map((a) => `${a.label}${a.is_default ? '*' : ''}`).join(', ') });
  check('   exactly one default, and it is the new one',
    otherAddrs.data.filter((a) => a.is_default).length === 1 && otherAddrs.data[0].label === 'Office');
  await call('add address unknown area -> 400', 'POST', '/api/addresses', {
    token: other, expect: 400, body: { line1: 'House 1', area: 'Lahore' } });
  await call('add address missing line1 -> 400', 'POST', '/api/addresses', {
    token: other, expect: 400, body: { area: 'F-7' } });
  await call('add address as owner -> 403', 'POST', '/api/addresses', {
    token: owner, expect: 403, body: { line1: 'x', area: 'F-7' } });
  await call('delivery estimate', 'POST', '/api/delivery-estimate', {
    token: cust, body: { restaurant_id: rid, address_id: addressId, items_count: 2 },
    note: (d) => `${d.minutes} min via ${d.source}, ${d.distance_km} km` });
  await call('recommendations (cart with a main)', 'GET', `/api/recommendations?items=${main.item_id}`,
    { note: (d) => `${d.length} suggestion(s)${d[0] ? ': ' + d[0].name : ''}` });
  await call('recommendations (empty cart) -> []', 'GET', '/api/recommendations?items=', { note: (d) => JSON.stringify(d) });
  const welcome = await call('promo WELCOME10 valid', 'POST', '/api/promos/validate', {
    token: cust, body: { code: 'WELCOME10', restaurant_id: rid, subtotal: 2000 }, note: (d) => `discount Rs ${d.discount}` });
  check('WELCOME10 on Rs 2,000 = Rs 200 off (10%, whole rupees)', welcome.data?.discount === 200, String(welcome.data?.discount));
  await call('promo below its Rs minimum -> 400 (RAISE)', 'POST', '/api/promos/validate', {
    token: cust, body: { code: 'WELCOME10', restaurant_id: rid, subtotal: 500 }, expect: 400 });
  await call('promo expired -> 400 (RAISE)', 'POST', '/api/promos/validate', {
    token: cust, body: { code: 'SAVE200', restaurant_id: rid, subtotal: 3000 }, expect: 400 });
  await call('promo unknown -> 400 (RAISE)', 'POST', '/api/promos/validate', {
    token: cust, body: { code: 'NOPE', restaurant_id: rid, subtotal: 3000 }, expect: 400 });

  console.log('\n=== orders ===');
  const items = [{ item_id: main.item_id, qty: 2 }, { item_id: side.item_id, qty: 1 }];
  const placed = await call('place order (place_order function)', 'POST', '/api/orders', {
    token: cust, body: { restaurant_id: rid, address_id: addressId, items, payment_method: 'card' }, expect: 201,
    note: (d) => `order ${d.order_id}, total ${d.total}, predicted ${d.predicted_minutes} min (${d.eta_source})` });
  const oid = placed.data?.order_id;
  created.orders.push(oid);
  check('predicted_minutes saved', placed.data?.predicted_minutes > 0, String(placed.data?.predicted_minutes));
  const foreign = (await call('restaurant 1 menu', 'GET', '/api/restaurants/1')).data.menu[0];
  await call('item from another restaurant -> 400 (RAISE)', 'POST', '/api/orders', {
    token: cust, body: { restaurant_id: rid, address_id: addressId, items: [{ item_id: foreign.item_id }], payment_method: 'card' }, expect: 400 });
  await call('order as owner -> 403', 'POST', '/api/orders', { token: owner, body: {}, expect: 403 });
  await call('my orders', 'GET', '/api/orders/mine', { token: cust, note: (d) => `${d.length} orders, newest ${d[0].order_id}` });
  const detail = await call('order detail + history', 'GET', `/api/orders/${oid}`, { token: cust,
    note: (d) => `${d.status}, ${d.items.length} lines, history: ${d.history.map((h) => h.new_status).join('>')}` });
  const d = detail.data || {};
  check('delivery fee = Rs 50 + Rs 15/km (whole rupees)', d.delivery_fee === Math.round(50 + 15 * d.distance_km),
    `Rs ${d.delivery_fee} for ${d.distance_km} km`);
  check('all order amounts are whole rupees', [d.subtotal, d.discount, d.delivery_fee, d.total].every(Number.isInteger),
    `sub ${d.subtotal}, disc ${d.discount}, fee ${d.delivery_fee}, total ${d.total}`);
  // Pakistan time: the database is set to Asia/Karachi (schema.sql), so sessions run at UTC+5.
  const [clock] = await query("SELECT EXTRACT(TIMEZONE FROM now())::int / 60 AS offset_min, current_setting('TimeZone') AS tz");
  check('database session clock is PKT (UTC+5)', clock.offset_min === 300, `${clock.tz}, offset ${clock.offset_min} min`);
  // Read both as plain wall-clock times: placed_at vs "UTC now + 5 h" must be within 2 minutes.
  const pktNowMs = Date.now() + 5 * 3600 * 1000;
  const placedMs = Date.parse(String(d.placed_at).replace(' ', 'T') + 'Z');
  check('new order placed_at is Pakistan time', Math.abs(pktNowMs - placedMs) < 2 * 60000,
    `placed_at ${d.placed_at}, PKT now ${new Date(pktNowMs).toISOString().slice(0, 16).replace('T', ' ')}`);
  await call("someone else's order -> 404", 'GET', `/api/orders/${oid}`, { token: other, expect: 404 });

  console.log('\n=== owner ===');
  await call('owner orders (active)', 'GET', '/api/owner/orders', { token: owner, note: (d) => `${d.length} active` });
  await call('owner orders (all)', 'GET', '/api/owner/orders?scope=all', { token: owner, note: (d) => `${d.length} rows` });
  await call('owner endpoint as customer -> 403', 'GET', '/api/owner/orders', { token: cust, expect: 403 });
  const acc = await call('accept order (assign_rider)', 'PATCH', `/api/owner/orders/${oid}/status`, {
    token: owner, body: { status: 'accepted' }, note: (d) => `${d.order.status}, rider ${d.order.rider_id}: ${d.note}` });
  check('rider was assigned', acc.data?.rider_assigned === true);
  await call('illegal jump accepted -> ready -> 400 (trigger)', 'PATCH', `/api/owner/orders/${oid}/status`, {
    token: owner, body: { status: 'ready' }, expect: 400 });
  await call("old word 'confirmed' -> 400 (no longer a status)", 'PATCH', `/api/owner/orders/${oid}/status`, {
    token: owner, body: { status: 'confirmed' }, expect: 400 });
  await call('bad status word -> 400', 'PATCH', `/api/owner/orders/${oid}/status`, { token: owner, body: { status: 'eaten' }, expect: 400 });

  console.log('\n=== rider ===');
  const jobs = await call('rider jobs', 'GET', '/api/rider/jobs', { token: rider,
    note: (d) => `${d.active.length} active, ${d.recent.length} recent` });
  check('new order is in rider jobs', jobs.data?.active.some((j) => j.order_id === oid));
  await call('picked_up before ready -> 400 (trigger)', 'PATCH', `/api/rider/orders/${oid}/status`, {
    token: rider, body: { status: 'picked_up' }, expect: 400 });
  await call('rider bad status -> 400', 'PATCH', `/api/rider/orders/${oid}/status`, { token: rider, body: { status: 'cancelled' }, expect: 400 });
  const before = jobs.data.rider;
  await call('rider location update', 'PATCH', '/api/rider/location', { token: rider, body: { lat: 33.70, lng: 73.05 } });
  await call('rider location restore', 'PATCH', '/api/rider/location', { token: rider, body: { lat: before.lat, lng: before.lng } });
  await call('rider location outside Islamabad/Rawalpindi -> 400', 'PATCH', '/api/rider/location', { token: rider, body: { lat: 31.5, lng: 74.3 }, expect: 400 });
  await call('rider location out of range -> 400', 'PATCH', '/api/rider/location', { token: rider, body: { lat: 200, lng: 0 }, expect: 400 });
  await call('owner cancels order', 'PATCH', `/api/owner/orders/${oid}/status`, { token: owner, body: { status: 'cancelled' },
    note: (d) => `${d.order.status}, payment ${d.order.payment_status}` });
  const after = await call('rider status after cancel', 'GET', '/api/rider/jobs', { token: rider, note: (d) => `rider is ${d.rider.status}` });
  check('rider freed by trigger', after.data?.rider.status === 'available');

  console.log('\n=== reviews ===');
  await call('review cancelled order -> 400 (trigger)', 'POST', `/api/orders/${oid}/review`, { token: cust, body: { rating: 5 }, expect: 400 });
  const [old] = await query(
    `SELECT o.order_id FROM orders o LEFT JOIN reviews r ON r.order_id = o.order_id
      WHERE o.customer_id = (SELECT user_id FROM users WHERE email = 'customer@demo.test')
        AND o.status = 'delivered' AND r.review_id IS NULL ORDER BY o.order_id DESC LIMIT 1`);
  created.reviewOrder = old.order_id;
  await call('review delivered order', 'POST', `/api/orders/${old.order_id}/review`, { token: cust, body: { rating: 4, comment: 'smoke test' }, expect: 201 });
  await call('review twice -> 409', 'POST', `/api/orders/${old.order_id}/review`, { token: cust, body: { rating: 4 }, expect: 409 });
  await call('rating out of range -> 400', 'POST', `/api/orders/${old.order_id}/review`, { token: cust, body: { rating: 9 }, expect: 400 });

  console.log('\n=== owner menu CRUD ===');
  await call('list menu items', 'GET', '/api/owner/menu-items', { token: owner, note: (d) => `${d.length} items` });
  const mi = await call('create menu item', 'POST', '/api/owner/menu-items', {
    token: owner, body: { name: `Smoke Special ${Date.now()}`, category: 'main', price: 450 }, expect: 201, note: (d) => `item ${d.item_id}` });
  created.menuItems.push(mi.data?.item_id);
  await call('update menu item', 'PUT', `/api/owner/menu-items/${mi.data.item_id}`, {
    token: owner, body: { price: 480, is_available: false }, note: (d) => `price Rs ${d.price}, available ${d.is_available}` });
  const moved = await call('change category (name -> category_id)', 'PUT', `/api/owner/menu-items/${mi.data.item_id}`, {
    token: owner, body: { category: 'side' }, note: (d) => `category ${d.category}` });
  check('category stored via menu_category', moved.data?.category === 'side');
  await call('unknown category -> 400', 'POST', '/api/owner/menu-items', { token: owner, body: { name: 'x', category: 'snack', price: 2 }, expect: 400 });
  await call('invalid price -> 400', 'POST', '/api/owner/menu-items', { token: owner, body: { name: 'x', category: 'main', price: -1 }, expect: 400 });
  await call('price with paisa (Rs 9.99) -> 400', 'POST', '/api/owner/menu-items', { token: owner, body: { name: 'x', category: 'main', price: 9.99 }, expect: 400 });
  await call("other restaurant's item -> 404", 'PUT', `/api/owner/menu-items/${foreign.item_id}`, { token: owner, body: { price: 1 }, expect: 404 });
  await call('delete menu item', 'DELETE', `/api/owner/menu-items/${mi.data.item_id}`, { token: owner, expect: 204 });
  created.menuItems = [];
  await call('delete item with order history -> 409', 'DELETE', `/api/owner/menu-items/${main.item_id}`, { token: owner, expect: 409 });

  console.log('\n=== admin (views) ===');
  await call('admin endpoint as owner -> 403', 'GET', '/api/admin/kpis', { token: owner, expect: 403 });
  await call('kpis (v_kpi_summary)', 'GET', '/api/admin/kpis', { token: admin,
    note: (d) => `revenue ${d.revenue}, orders ${d.order_count}, AOV ${d.avg_order_value}, cancel ${d.cancellation_rate_pct}%, ${d.avg_delivery_minutes} min` });
  await call('sales-daily (v_daily_sales)', 'GET', '/api/admin/sales-daily?days=14', { token: admin, note: (d) => `${d.length} days, last ${d.at(-1).sales_date}` });
  await call('orders-hourly (v_hourly_orders)', 'GET', '/api/admin/orders-hourly', { token: admin, note: (d) => `${d.length} hours` });
  await call('top-restaurants (v_restaurant_performance)', 'GET', '/api/admin/top-restaurants?limit=3', { token: admin,
    note: (d) => d.map((r) => `${r.name} #${r.area_rank} in ${r.area}`).join('; ') });
  await call('top-items (v_top_items)', 'GET', '/api/admin/top-items?limit=3', { token: admin, note: (d) => d.map((i) => i.item_name).join(', ') });
  await call('delivery-accuracy (v_delivery_accuracy)', 'GET', '/api/admin/delivery-accuracy?days=7', { token: admin,
    note: (d) => `${d.daily.length} days, overall MAE model ${d.overall.mae_model}` });
  await call('list promos', 'GET', '/api/admin/promos', { token: admin, note: (d) => `${d.length} promos` });
  const promo = await call('create promo', 'POST', '/api/admin/promos', { token: admin, expect: 201,
    body: { code: `SMOKE${Date.now() % 100000}`, discount_type: 'percent', discount_value: 15, max_discount: 400, min_order: 1000,
            valid_from: '2026-01-01T00:00', valid_to: '2027-01-01T00:00', usage_limit: 50 },
    note: (d) => `${d.code} id ${d.promo_id}` });
  await call('bad promo (percent > 100) -> 400 (CHECK)', 'POST', '/api/admin/promos', { token: admin, expect: 400,
    body: { code: 'BADPCT', discount_type: 'percent', discount_value: 150, valid_from: '2026-01-01', valid_to: '2027-01-01' } });
  await call('fractional flat promo (Rs 150.50) -> 400', 'POST', '/api/admin/promos', { token: admin, expect: 400,
    body: { code: 'BADFLAT', discount_type: 'flat', discount_value: 150.5, valid_from: '2026-01-01', valid_to: '2027-01-01' } });
  await call('update promo', 'PUT', `/api/admin/promos/${promo.data.promo_id}`, { token: admin, body: { is_active: false, discount_value: 20 },
    note: (d) => `value ${d.discount_value}, active ${d.is_active}` });
  await call('delete promo', 'DELETE', `/api/admin/promos/${promo.data.promo_id}`, { token: admin, expect: 204 });
  await call('delete used promo -> 409', 'DELETE', '/api/admin/promos/1', { token: admin, expect: 409 });

  console.log('\n=== PostgreSQL version: same behaviour as MySQL ===');
  await call('login ignores upper/lower case', 'POST', '/api/auth/login', { body: { email: 'Customer@Demo.Test', password: PW } });
  await call('promo code in lower case is accepted', 'POST', '/api/promos/validate', {
    token: cust, body: { code: 'welcome10', restaurant_id: rid, subtotal: 2000 }, note: (d) => `discount Rs ${d.discount}` });
  // searched again here: the review above may have changed a rating in the first result
  const low = await call('search in lower case', 'GET', `/api/restaurants?search=${encodeURIComponent(term.toLowerCase())}`, { note: (d) => `${d.length} rows` });
  const up = await call('search ignores upper/lower case', 'GET', `/api/restaurants?search=${encodeURIComponent(term.toUpperCase())}`, { note: (d) => `${d.length} rows` });
  check('   same result in both cases', up.data.length > 0 && JSON.stringify(up.data) === JSON.stringify(low.data));
  check('estimate uses the model in the database', placed.data?.eta_source === 'ml', placed.data?.eta_source);
  await call('delivery estimate without address_id (default address)', 'POST', '/api/delivery-estimate', {
    token: cust, body: { restaurant_id: rid }, note: (d) => `${d.minutes} min via ${d.source}` });
  await call('wrong type in the body -> 400, not 500', 'POST', '/api/orders', {
    token: cust, body: { restaurant_id: 'abc', address_id: addressId, items, payment_method: 'card' }, expect: 400 });

  console.log('\n=== misc ===');
  await call('unknown route -> 404', 'GET', '/api/nope', { expect: 404 });
  await call('admin token works for /me', 'GET', '/api/me', { token: admin, note: (d) => d.role });
}

async function cleanup() {
  // Remove everything this test created (children first).
  if (created.reviewOrder) await query('DELETE FROM reviews WHERE order_id = $1 AND comment = $2', [created.reviewOrder, 'smoke test']);
  for (const id of created.menuItems.filter(Boolean)) await query('DELETE FROM menu_items WHERE item_id = $1', [id]);
  for (const id of created.orders.filter(Boolean)) await query('DELETE FROM orders WHERE order_id = $1', [id]);
  for (const id of created.customers.filter(Boolean)) {
    // a customer is a users row; their addresses cascade, their orders must go first
    await query('DELETE FROM orders WHERE customer_id = $1', [id]);
    await query("DELETE FROM users WHERE user_id = $1 AND role = 'customer'", [id]);
  }
}

main()
  .catch((err) => { console.error('CRASH', err); check('test script ran to the end', false, err.message); })
  .finally(async () => {
    await cleanup();
    const ok = summary();
    await stop();
    process.exit(ok ? 0 : 1);
  });
