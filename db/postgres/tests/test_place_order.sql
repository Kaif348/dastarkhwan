-- =============================================================================
-- Tests for place_order. The same cases as db/mysql/tests/test_place_order.sql
-- (T1 to T9), plus two about PostgreSQL specifics (T10, T11).
-- Run: node scripts/run_sql.js db/postgres/tests/test_place_order.sql
-- =============================================================================
BEGIN;
-- @include db/postgres/tests/helpers.sql

DO $$
DECLARE
  c INTEGER;  a INTEGER;  u_admin INTEGER;             -- customer, address, staff account
  r_open INTEGER;  r_closed INTEGER;                   -- restaurants
  i_main INTEGER;  i_side INTEGER;  i_off INTEGER;  i_other INTEGER;
  cart_ok JSONB;  cart_closed JSONB;  cart_foreign JSONB;  cart_off JSONB;  cart_small JSONB;
  o1 INTEGER;
  t TIMESTAMP := now() AT TIME ZONE 'Asia/Karachi';    -- the clock place_order looks at
  call_fmt CONSTANT TEXT := 'SELECT place_order(%s, %s, %s, %L, %L, %L)';
BEGIN
  -- -------------------------------------------------------------- fixtures
  INSERT INTO users (full_name, email, phone, role)
  VALUES ('TST Customer', 'po.customer@tests.invalid', '0300-0000001', 'customer') RETURNING user_id INTO c;
  INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
  VALUES (c, 'Home', '1 Test Street', 'Test Area', 31.900000, 74.700000, TRUE) RETURNING address_id INTO a;

  -- Open 24h (opens = closes), minimum order Rs 1,000. All money is whole rupees.
  INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
  VALUES ('TST Open Kitchen', 'Test Area', 31.905000, 74.705000, '00:00', '00:00', 1000.00)
  RETURNING restaurant_id INTO r_open;
  -- Opens 1h from now, closes 2h from now -> closed right now, whatever the clock says.
  INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
  VALUES ('TST Closed Kitchen', 'Test Area', 31.905000, 74.705000,
          (t + INTERVAL '1 hour')::time, (t + INTERVAL '2 hours')::time, 0.00)
  RETURNING restaurant_id INTO r_closed;

  INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available)
  VALUES (r_open, 'TST Main', 1, 800.00, TRUE) RETURNING item_id INTO i_main;
  INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available)
  VALUES (r_open, 'TST Side', 2, 300.00, TRUE) RETURNING item_id INTO i_side;
  INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available)
  VALUES (r_open, 'TST Sold Out', 1, 500.00, FALSE) RETURNING item_id INTO i_off;
  INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available)
  VALUES (r_closed, 'TST Other Main', 1, 900.00, TRUE) RETURNING item_id INTO i_other;

  -- a staff account (not a customer) to prove place_order checks the role
  INSERT INTO users (full_name, email, password_hash, role)
  VALUES ('TST Admin', 'po.admin@tests.invalid', REPEAT('x', 60), 'admin') RETURNING user_id INTO u_admin;

  INSERT INTO promotions (code, restaurant_id, discount_type, discount_value, max_discount, min_order,
                          valid_from, valid_to, usage_limit, times_used)
  VALUES ('TST_OK',      r_open, 'percent', 10, 500.00, 0.00, now() - INTERVAL '1 day',  now() + INTERVAL '30 days', NULL, 0),
         ('TST_EXPIRED', NULL,   'percent', 10, NULL,   0.00, now() - INTERVAL '30 days', now() - INTERVAL '1 day',  NULL, 0),
         ('TST_ONCE',    NULL,   'flat',   200, NULL,   0.00, now() - INTERVAL '1 day',  now() + INTERVAL '30 days', 1,    0);

  cart_ok      := jsonb_build_array(jsonb_build_object('item_id', i_main, 'qty', 1), jsonb_build_object('item_id', i_side));  -- Rs 1,100
  cart_closed  := jsonb_build_array(jsonb_build_object('item_id', i_other, 'qty', 2));
  cart_foreign := jsonb_build_array(jsonb_build_object('item_id', i_main), jsonb_build_object('item_id', i_other));
  cart_off     := jsonb_build_array(jsonb_build_object('item_id', i_main), jsonb_build_object('item_id', i_side), jsonb_build_object('item_id', i_off));
  cart_small   := jsonb_build_array(jsonb_build_object('item_id', i_side));                                                  -- Rs 300

  -- -------------------------------------------------------------- cases
  -- T1 success (with a valid 10% promo)
  o1 := pg_temp.tst_expect('T1 success: valid order + promo', format(call_fmt, c, r_open, a, cart_ok, 'TST_OK', 'card'));
  PERFORM pg_temp.tst_check('T1a order row created as placed', status = 'placed',
                            format('order created, status=%s', status)) FROM orders WHERE order_id = o1;
  PERFORM pg_temp.tst_check('T1b subtotal Rs 1,100, discount Rs 110, total = sub - disc + fee',
                            subtotal = 1100 AND discount = 110 AND total = subtotal - discount + delivery_fee,
                            format('sub=%s disc=%s fee=%s total=%s km=%s', subtotal, discount, delivery_fee, total, distance_km))
     FROM orders WHERE order_id = o1;
  PERFORM pg_temp.tst_check('T1h fee = Rs 50 + Rs 15/km, rounded to whole rupees',
                            delivery_fee = ROUND(50 + 15 * distance_km) AND total = ROUND(total),
                            format('fee=%s for %s km', delivery_fee, distance_km))
     FROM orders WHERE order_id = o1;
  PERFORM pg_temp.tst_check('T1c 2 line items with price snapshot',
                            COUNT(*) = 2 AND SUM(quantity * unit_price) = 1100,
                            format('%s items, sum=%s', COUNT(*), SUM(quantity * unit_price)))
     FROM order_items WHERE order_id = o1;
  PERFORM pg_temp.tst_check('T1d card payment recorded as paid',
                            p.status = 'paid' AND p.amount = o.total, format('%s %s %s', p.method, p.status, p.amount))
     FROM payments p JOIN orders o USING (order_id) WHERE order_id = o1;
  PERFORM pg_temp.tst_check('T1e promo usage incremented to 1', times_used = 1, format('times_used=%s', times_used))
     FROM promotions WHERE code = 'TST_OK';
  PERFORM pg_temp.tst_check('T1g promo_redemption row written for the order', COUNT(*) = 1,
                            format('%s redemption row(s)', COUNT(*)))
     FROM promo_redemption r JOIN promotions p USING (promo_id) WHERE r.order_id = o1 AND p.code = 'TST_OK';
  PERFORM pg_temp.tst_check('T1f trigger wrote history NULL -> placed',
                            COUNT(*) = 1 AND bool_and(old_status IS NULL AND new_status = 'placed'),
                            format('%s history row(s)', COUNT(*)))
     FROM order_status_history WHERE order_id = o1;

  -- T2 to T5: refused orders
  PERFORM pg_temp.tst_expect('T2 closed restaurant',
    format(call_fmt, c, r_closed, a, cart_closed, NULL, 'card'), 'Restaurant is closed');
  PERFORM pg_temp.tst_expect('T3 item from another restaurant',
    format(call_fmt, c, r_open, a, cart_foreign, NULL, 'card'), 'does not belong to this restaurant');
  PERFORM pg_temp.tst_expect('T4 unavailable item',
    format(call_fmt, c, r_open, a, cart_off, NULL, 'card'), 'is not available');
  PERFORM pg_temp.tst_expect('T5 expired promo',
    format(call_fmt, c, r_open, a, cart_ok, 'TST_EXPIRED', 'card'), 'Promo code has expired');

  -- T6 usage_limit reached: first use succeeds (1 of 1), second is refused
  PERFORM pg_temp.tst_expect('T6a single-use promo: first use OK',
    format(call_fmt, c, r_open, a, cart_ok, 'TST_ONCE', 'cash'));
  PERFORM pg_temp.tst_expect('T6b single-use promo: second use refused',
    format(call_fmt, c, r_open, a, cart_ok, 'TST_ONCE', 'cash'), 'usage limit reached');

  -- T7 below restaurant minimum
  PERFORM pg_temp.tst_expect('T7 below min order (Rs 300 < Rs 1,000)',
    format(call_fmt, c, r_open, a, cart_small, NULL, 'card'), 'Subtotal Rs 300 is below the restaurant minimum of Rs 1,000');

  -- T9 only a customer can order (the FK cannot check the role, so place_order does)
  PERFORM pg_temp.tst_expect('T9 a non-customer user cannot place an order',
    format(call_fmt, u_admin, r_open, a, cart_ok, NULL, 'card'), 'Customer not found');

  -- T8 atomicity: the failed calls left nothing behind
  PERFORM pg_temp.tst_check('T8a only the 2 successful orders exist', COUNT(*) = 2,
                            format('%s orders for test customer', COUNT(*))) FROM orders WHERE customer_id = c;
  PERFORM pg_temp.tst_check('T8c exactly 2 redemptions (no redemption for failed calls)', COUNT(*) = 2,
                            format('%s redemption(s)', COUNT(*)))
     FROM promo_redemption r JOIN orders o USING (order_id) WHERE o.customer_id = c;
  PERFORM pg_temp.tst_check('T8b failed promo attempts did not consume uses',
                            STRING_AGG(format('%s=%s', code, times_used), ',' ORDER BY code) = 'TST_EXPIRED=0,TST_OK=1,TST_ONCE=1',
                            STRING_AGG(format('%s=%s', code, times_used), ',' ORDER BY code))
     FROM promotions WHERE code IN ('TST_OK', 'TST_EXPIRED', 'TST_ONCE');

  -- T10, T11: PostgreSQL specifics
  PERFORM pg_temp.tst_expect('T10 promo codes ignore upper/lower case (collation ci_ai, as in MySQL)',
    format(call_fmt, c, r_open, a, cart_ok, 'tst_ok', 'card'));
  PERFORM pg_temp.tst_expect('T11 cart line without an item_id',
    format(call_fmt, c, r_open, a, '[{"qty": 1}]', NULL, 'card'), 'Every item needs an item_id');
END $$;

-- ---------------------------------------------------------------- report
SELECT n, result, test_name, expected, actual FROM tst_results ORDER BY n;
SELECT COUNT(*) FILTER (WHERE result = 'PASS') AS passed,
       COUNT(*) FILTER (WHERE result = 'FAIL') AS failed, COUNT(*) AS total FROM tst_results;
ROLLBACK;
