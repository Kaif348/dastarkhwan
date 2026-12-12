// END-TO-END CHECKPOINT (API level), exactly the brief's story:
//   customer logs in -> places order -> owner accepts (rider assigned) ->
//   preparing -> ready -> rider picked_up -> delivered -> customer reviews
//   npm --workspace server run test:e2e
// The order stays in the database afterwards (it is a real, completed order).
const { start, stop, call, check, summary, query } = require('./helpers');

async function login(email) {
  return (await call(`login ${email}`, 'POST', '/api/auth/login', { body: { email, password: 'Demo@123' } })).data.token;
}

async function main() {
  await start();
  const cust = await login('customer@demo.test');
  const owner = await login('owner@demo.test');
  const rider = await login('rider@demo.test');
  const riderMe = (await call('rider profile', 'GET', '/api/me', { token: rider })).data;
  const rid = (await call('owner profile', 'GET', '/api/me', { token: owner })).data.restaurant_id;

  // 1. customer places an order
  const menu = (await call('restaurant menu', 'GET', `/api/restaurants/${rid}`)).data.menu.filter((m) => m.is_available);
  const main = menu.find((m) => m.category === 'main');
  const side = menu.find((m) => m.category === 'side');
  // 0. Checkout's "Deliver to" list must be filled after every rebuild and every
  //    login (bug: it showed empty after re-login). The seed guarantees an address;
  //    a second login must see the same list; a stale token must be rejected (401),
  //    which the client turns into "session expired, log in again".
  const [dbAddr] = await query(
    `SELECT COUNT(*) AS n, COUNT(*) FILTER (WHERE a.is_default) AS defaults FROM addresses a
       JOIN users u ON u.user_id = a.customer_id WHERE u.email = 'customer@demo.test'`);
  check('0a. seed: demo customer has a default address', Number(dbAddr.n) >= 1 && Number(dbAddr.defaults) >= 1,
    `${dbAddr.n} address(es), ${dbAddr.defaults} default`);
  const addrs1 = (await call('0b. Deliver-to list (first login)', 'GET', '/api/addresses', { token: cust,
    note: (d) => d.map((a) => `${a.label}: ${a.line1}`).join('; ') })).data;
  check('    list is not empty and the default is first', addrs1.length >= 1 && addrs1[0].is_default === true);
  const cust2 = await login('customer@demo.test');                       // re-login
  const addrs2 = (await call('0c. Deliver-to list after re-login', 'GET', '/api/addresses', { token: cust2,
    note: (d) => `${d.length} address(es)` })).data;
  check('    same addresses after re-login', JSON.stringify(addrs2) === JSON.stringify(addrs1));
  await call('0d. stale/invalid token -> 401 (client logs out)', 'GET', '/api/addresses',
    { token: `${cust2.slice(0, -4)}xxxx`, expect: 401 });
  const addr = addrs2[0];
  const placed = await call('1. customer places order', 'POST', '/api/orders', {
    token: cust, expect: 201,
    body: { restaurant_id: rid, address_id: addr.address_id, items: [{ item_id: main.item_id, qty: 2 }, { item_id: side.item_id }], payment_method: 'cash' },
    note: (d) => `order ${d.order_id}, total Rs ${d.total}, predicted ${d.predicted_minutes} min (${d.eta_source})` });
  const oid = placed.data.order_id;

  // 2. owner accepts -> assign_rider runs
  const acc = await call('2. owner accepts', 'PATCH', `/api/owner/orders/${oid}/status`, {
    token: owner, body: { status: 'accepted' }, note: (d) => `${d.order.status}, ${d.note}` });
  check('   rider assigned on accept', acc.data.order.rider_id !== null, `rider_id ${acc.data.order.rider_id}`);
  check('   it is the demo rider (nearest)', acc.data.order.rider_id === riderMe.rider_id);

  // 3-4. kitchen
  await call('3. owner: preparing', 'PATCH', `/api/owner/orders/${oid}/status`, { token: owner, body: { status: 'preparing' } });
  await call('4. owner: ready', 'PATCH', `/api/owner/orders/${oid}/status`, { token: owner, body: { status: 'ready' } });

  // 5-6. rider
  const jobs = await call('   rider sees the job', 'GET', '/api/rider/jobs', { token: rider, note: (d) => `${d.active.length} active, rider ${d.rider.status}` });
  check('   job is in rider list', jobs.data.active.some((j) => j.order_id === oid));
  await call('5. rider: picked_up', 'PATCH', `/api/rider/orders/${oid}/status`, { token: rider, body: { status: 'picked_up' } });
  const del = await call('6. rider: delivered', 'PATCH', `/api/rider/orders/${oid}/status`, {
    token: rider, body: { status: 'delivered' }, note: (d) => `delivered_at ${d.delivered_at}, actual ${d.actual_minutes} min, payment ${d.payment_status}` });
  check('   trigger set delivered_at + actual_minutes', del.data.delivered_at && del.data.actual_minutes !== null);
  check('   cash payment settled', del.data.payment_status === 'paid');
  const after = (await call('   rider after delivery', 'GET', '/api/rider/jobs', { token: rider, note: (d) => `rider ${d.rider.status}` })).data;
  check('   rider freed', after.rider.status === 'available');

  // 7. review
  const [before] = await query('SELECT rating_count FROM restaurants WHERE restaurant_id = $1', [rid]);
  await call('7. customer reviews', 'POST', `/api/orders/${oid}/review`, { token: cust, body: { rating: 5, comment: 'E2E: hot and fast!' }, expect: 201 });
  const [afterR] = await query('SELECT rating_avg, rating_count FROM restaurants WHERE restaurant_id = $1', [rid]);
  check('   restaurant rating_count +1 (trigger)', afterR.rating_count === before.rating_count + 1, `${before.rating_count} -> ${afterR.rating_count}, avg ${afterR.rating_avg}`);

  // final picture
  const final = (await call('   customer views order', 'GET', `/api/orders/${oid}`, { token: cust,
    note: (d) => d.history.map((h) => h.new_status).join(' > ') })).data;
  check('   full history recorded',
    final.history.map((h) => h.new_status).join(',') === 'placed,accepted,preparing,ready,picked_up,delivered');
  check('   review stored', final.review_rating === 5);
}

main()
  .catch((err) => { console.error('CRASH', err); check('script ran to the end', false, err.message); })
  .finally(async () => {
    const ok = summary();
    console.log(ok ? 'E2E CHECKPOINT: PASS' : 'E2E CHECKPOINT: FAIL');
    await stop();
    process.exit(ok ? 0 : 1);
  });
