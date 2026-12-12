// Checks a deployed site from the outside, as a browser would use it.
//   node scripts/verify_deploy.js https://your-app.vercel.app           read-only checks
//   node scripts/verify_deploy.js https://your-app.vercel.app --order   also takes one real order
//                                                        through all steps until "delivered"
// Uses only the public demo logins. Prints PASS/FAIL; exit code 1 if anything failed.
const base = (process.argv[2] || '').replace(/\/+$/, '');
const withOrder = process.argv.includes('--order');
if (!/^https?:\/\//.test(base)) {
  console.error('usage: node scripts/verify_deploy.js https://your-app.vercel.app [--order]');
  process.exit(1);
}

let passed = 0;
let failed = 0;
function check(label, ok, detail = '') {
  if (ok) passed += 1; else failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail !== '' ? `  -> ${detail}` : ''}`);
  return ok;
}

async function http(path, { method = 'GET', token, body } = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(base + path, {
      method,
      signal: AbortSignal.timeout(45000),              // the first call may wake up Neon
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, type: res.headers.get('content-type') || '', text, data, ms: Date.now() - t0 };
  } catch (err) {
    return { status: 0, type: '', text: '', data: { error: err.cause?.message || err.message }, ms: Date.now() - t0 };
  }
}

// One API call with the expected status and an optional test on the answer.
async function api(label, path, opts = {}) {
  const { expect = 200, test, note } = opts;
  const r = await http(path, opts);
  let ok = r.status === expect;
  let detail = r.data?.error || '';
  try {
    if (ok && test) ok = Boolean(test(r.data));
    if (ok && note) detail = note(r.data);
  } catch (err) { ok = false; detail = err.message; }
  check(label, ok, `${r.status} in ${r.ms} ms${detail ? `, ${detail}` : ''}`);
  return r.data;
}

async function main() {
  console.log(`Checking ${base}\n`);
  console.log('Website');
  const home = await http('/');
  check('home page', home.status === 200 && home.text.includes('id="root"'), `${home.status} in ${home.ms} ms`);
  const deep = await http('/restaurants/22');
  check('page address opened directly', deep.status === 200 && deep.text.includes('id="root"'), deep.status);
  const img = await http('/img/card/karahi.webp');
  check('food photo', img.status === 200 && img.type.includes('webp'), `${img.status} ${img.type}`);

  console.log('\nAPI and database');
  const health = await api('health (no database)', '/api/health', { test: (d) => d.ok === true });
  if (!health?.ok) throw new Error('the API does not answer: check the function log in Vercel');
  const list = await api('restaurant list', '/api/restaurants', { test: (d) => d.length > 0, note: (d) => `${d.length} restaurants` });
  if (!Array.isArray(list)) throw new Error('the API cannot read the database: check DATABASE_URL in Vercel');
  await api('filters', '/api/restaurants/filters', { test: (d) => d.areas.length && d.cuisines.length });
  await api('unknown address -> 404', '/api/nope', { expect: 404 });
  await api('no login -> 401', '/api/orders/mine', { expect: 401 });

  console.log('\nDemo logins');
  const token = {};
  const user = {};
  for (const role of ['customer', 'owner', 'rider', 'admin']) {
    const d = await api(`login ${role}`, '/api/auth/login', { method: 'POST', body: { email: `${role}@demo.test`, password: 'Demo@123' }, test: (x) => x.token && x.user.role === role });
    token[role] = d?.token;
    user[role] = d?.user;
  }
  if (!Object.values(token).every(Boolean)) throw new Error('a demo login failed: check JWT_SECRET in Vercel and npm run db:seed');

  console.log('\nCustomer');
  const rid = user.owner.restaurant_id;
  const rest = await api('restaurant page', `/api/restaurants/${rid}`, { test: (d) => d.menu.length > 0, note: (d) => `${d.name}, ${d.menu.length} dishes` });
  const addresses = await api('saved addresses', '/api/addresses', { token: token.customer, test: (d) => d.length > 0 });
  const main = rest.menu.filter((m) => m.is_available && m.category === 'main');
  await api('delivery estimate from the ML model', '/api/delivery-estimate', { method: 'POST', token: token.customer, body: { restaurant_id: rid, items_count: 2 },
    test: (d) => d.minutes > 0 && d.source === 'ml', note: (d) => `${d.minutes} min, ${d.source}` });
  await api('"People also ordered"', `/api/recommendations?items=${main[0].item_id}`, { test: (d) => Array.isArray(d), note: (d) => `${d.length} suggestions` });
  await api('my orders', '/api/orders/mine', { token: token.customer, test: (d) => Array.isArray(d) });
  await api('customer cannot open admin data -> 403', '/api/admin/kpis', { token: token.customer, expect: 403 });

  console.log('\nOwner, rider, admin');
  await api('owner: orders', '/api/owner/orders', { token: token.owner, test: (d) => Array.isArray(d) });
  await api('owner: menu', '/api/owner/menu-items', { token: token.owner, test: (d) => d.length > 0 });
  await api('rider: jobs', '/api/rider/jobs', { token: token.rider, test: (d) => Array.isArray(d.active), note: (d) => `rider is ${d.rider.status}` });
  await api('admin: KPIs', '/api/admin/kpis', { token: token.admin, test: (d) => d.order_count > 0, note: (d) => `${d.order_count} orders` });
  await api('admin: sales per day', '/api/admin/sales-daily?days=30', { token: token.admin, test: (d) => d.length > 0 });
  await api('admin: prediction accuracy', '/api/admin/delivery-accuracy?days=30', { token: token.admin, test: (d) => d.daily.length > 0, note: (d) => `model ${d.overall.mae_model} min, formula ${d.overall.mae_formula} min` });

  if (withOrder) {
    console.log('\nOne order from start to end');
    const items = main.slice(0, 2).map((m) => ({ item_id: m.item_id, qty: 2 }));
    const o = await api('customer places an order', '/api/orders', { method: 'POST', token: token.customer, expect: 201,
      body: { restaurant_id: rid, address_id: addresses[0].address_id, items, payment_method: 'cash' }, note: (d) => `order ${d.order_id}, Rs ${d.total}` });
    if (o?.order_id) {
      const step = (who, status) => api(`${who}: ${status}`, `/api/${who}/orders/${o.order_id}/status`, { method: 'PATCH', token: token[who], body: { status } });
      const accepted = await step('owner', 'accepted');
      check('a rider was assigned', Boolean(accepted?.order?.rider_id), `rider ${accepted?.order?.rider_id}`);
      await step('owner', 'preparing');
      await step('owner', 'ready');
      if (accepted?.order?.rider_id === user.rider.rider_id) {
        await step('rider', 'picked_up');
        await step('rider', 'delivered');
        await api('customer sees it as delivered', `/api/orders/${o.order_id}`, { token: token.customer, test: (d) => d.status === 'delivered' && d.history.length === 6 });
      } else {
        check('the demo rider got the order', false, 'another rider was nearer or the demo rider is busy: finish the open job first');
      }
    }
  } else {
    console.log('\n(no order placed; add --order to test ordering as well)');
  }
}

main()
  .catch((err) => { failed += 1; console.log(`FAIL  stopped: ${err.message}`); })
  .finally(() => {
    console.log(`\n${passed}/${passed + failed} passed\nDEPLOYMENT CHECK: ${failed ? 'FAIL' : 'PASS'}`);
    process.exitCode = failed ? 1 : 0;
  });
