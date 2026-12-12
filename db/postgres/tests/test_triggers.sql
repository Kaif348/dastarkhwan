-- =============================================================================
-- Tests for the triggers (and assign_rider along the way). The same cases as
-- db/mysql/tests/test_triggers.sql, plus X12 (history-load bypass is off by default).
-- Run: node scripts/run_sql.js db/postgres/tests/test_triggers.sql
--
-- The fixtures sit far outside the generated city, so the test rider is guaranteed to
-- be the nearest one for assign_rider.
-- =============================================================================
BEGIN;
-- @include db/postgres/tests/helpers.sql

DO $$
DECLARE
  c INTEGER;  a INTEGER;  r INTEGER;  item INTEGER;  rider INTEGER;
  o1 INTEGER;  o2 INTEGER;  o3 INTEGER;  got_rider INTEGER;
  place TEXT;
  set_status CONSTANT TEXT := 'UPDATE orders SET status = %L WHERE order_id = %s';
  full_history CONSTANT TEXT := '->placed,placed->accepted,accepted->preparing,preparing->ready,ready->picked_up,picked_up->delivered';
BEGIN
  -- -------------------------------------------------------------- fixtures
  INSERT INTO users (full_name, email, phone, role)
  VALUES ('TST Customer', 'trg.customer@tests.invalid', '0300-0000002', 'customer') RETURNING user_id INTO c;
  INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
  VALUES (c, 'Home', '2 Test Street', 'Test Area', 31.950000, 74.750000, TRUE) RETURNING address_id INTO a;
  INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
  VALUES ('TST Trigger Kitchen', 'Test Area', 31.955000, 74.755000, '00:00', '00:00', 0.00) RETURNING restaurant_id INTO r;
  INSERT INTO menu_items (restaurant_id, name, category_id, price) VALUES (r, 'TST Meal', 1, 650.00) RETURNING item_id INTO item;
  -- Rider standing exactly at the restaurant -> distance 0 -> picked first.
  INSERT INTO riders (full_name, phone, vehicle, status, lat, lng)
  VALUES ('TST Rider', '0300-0000003', 'scooter', 'available', 31.955000, 74.755000) RETURNING rider_id INTO rider;
  -- place_order call; the payment method is filled in per order
  place := format('SELECT place_order(%s, %s, %s, %L, NULL, %%L)', c, r, a, jsonb_build_array(jsonb_build_object('item_id', item)));

  -- ============================================================== ORDER 1: happy path
  o1 := pg_temp.tst_expect('setup: place order 1 (cash)', format(place, 'cash'));

  -- ---- illegal jumps are rejected
  PERFORM pg_temp.tst_expect('X1 illegal jump placed -> delivered', format(set_status, 'delivered', o1), 'Illegal status change: placed -> delivered');
  PERFORM pg_temp.tst_expect('X2 illegal jump placed -> picked_up', format(set_status, 'picked_up', o1), 'Illegal status change: placed -> picked_up');
  PERFORM pg_temp.tst_check('X3 rejected updates changed nothing',
                            o.status = 'placed' AND (SELECT COUNT(*) FROM order_status_history h WHERE h.order_id = o1) = 1,
                            format('status=%s, history rows=%s', o.status, (SELECT COUNT(*) FROM order_status_history h WHERE h.order_id = o1)))
     FROM orders o WHERE o.order_id = o1;

  -- ---- pretend the order was placed 37 minutes ago (status unchanged -> no trigger)
  --      (whole seconds, like place_order: now() has microseconds, and the column would round them up)
  PERFORM pg_temp.tst_expect('setup: back-date placed_at by 37 min',
    format('UPDATE orders SET placed_at = date_trunc(''second'', now()) - INTERVAL ''37 minutes'' WHERE order_id = %s', o1));

  PERFORM pg_temp.tst_expect('L1 placed -> accepted', format(set_status, 'accepted', o1));
  PERFORM pg_temp.tst_expect('L2 accepted -> preparing', format(set_status, 'preparing', o1));
  PERFORM pg_temp.tst_expect('X4a illegal skip preparing -> picked_up', format(set_status, 'picked_up', o1), 'Illegal status change: preparing -> picked_up');
  PERFORM pg_temp.tst_expect('L2b preparing -> ready', format(set_status, 'ready', o1));
  PERFORM pg_temp.tst_expect('X4 picked_up with no rider is rejected', format(set_status, 'picked_up', o1), 'no rider assigned');

  got_rider := pg_temp.tst_expect('L3 assign_rider', format('SELECT assign_rider(%s)', o1));
  PERFORM pg_temp.tst_check('R1 nearest (test) rider assigned and marked busy',
                            o.rider_id = rider AND got_rider = rider AND rd.status = 'busy', format('rider status=%s', rd.status))
     FROM orders o JOIN riders rd USING (rider_id) WHERE o.order_id = o1;
  PERFORM pg_temp.tst_expect('R2 second assign_rider on same order refused', format('SELECT assign_rider(%s)', o1), 'already has rider');

  PERFORM pg_temp.tst_expect('L4 ready -> picked_up', format(set_status, 'picked_up', o1));
  PERFORM pg_temp.tst_expect('L5 picked_up -> delivered', format(set_status, 'delivered', o1));

  -- ---- what the triggers filled in
  PERFORM pg_temp.tst_check('D1 delivered_at set by trigger', delivered_at IS NOT NULL AND delivered_at >= placed_at,
                            format('placed=%s delivered=%s', placed_at, delivered_at)) FROM orders WHERE order_id = o1;
  PERFORM pg_temp.tst_check('D2 actual_minutes computed = 37', actual_minutes BETWEEN 37 AND 38,
                            format('actual_minutes=%s', actual_minutes)) FROM orders WHERE order_id = o1;
  PERFORM pg_temp.tst_check('H1 history has all 6 steps in order',
                            STRING_AGG(format('%s->%s', old_status, new_status), ',' ORDER BY history_id) = full_history,
                            STRING_AGG(format('%s->%s', old_status, new_status), ',' ORDER BY history_id))
     FROM order_status_history WHERE order_id = o1;
  PERFORM pg_temp.tst_check('H2 last history time = delivered_at', MAX(h.changed_at) = MAX(o.delivered_at),
                            format('last change=%s', MAX(h.changed_at)))
     FROM order_status_history h JOIN orders o USING (order_id) WHERE order_id = o1;
  PERFORM pg_temp.tst_check('F1 rider freed (available again)', status = 'available', format('rider status=%s', status))
     FROM riders WHERE rider_id = rider;
  PERFORM pg_temp.tst_check('P1 cash payment settled on delivery', p.status = 'paid' AND p.paid_at = o.delivered_at,
                            format('%s %s paid_at=%s', p.method, p.status, p.paid_at))
     FROM payments p JOIN orders o USING (order_id) WHERE order_id = o1;
  PERFORM pg_temp.tst_expect('X5 delivered is final (delivered -> cancelled)', format(set_status, 'cancelled', o1), 'Illegal status change: delivered -> cancelled');

  -- ============================================================== reviews + rating_avg
  o2 := pg_temp.tst_expect('setup: place order 2', format(place, 'card'));
  PERFORM pg_temp.tst_expect('V1 review of undelivered order rejected',
    format('INSERT INTO reviews (order_id, rating) VALUES (%s, 5)', o2), 'Only delivered orders can be reviewed');
  PERFORM pg_temp.tst_check('V2 rating cache empty before any review', rating_avg IS NULL AND rating_count = 0,
                            format('avg=%s count=%s', rating_avg, rating_count)) FROM restaurants WHERE restaurant_id = r;

  PERFORM pg_temp.tst_expect('V3 review order 1 with 4 stars', format('INSERT INTO reviews (order_id, rating) VALUES (%s, 4)', o1));
  PERFORM pg_temp.tst_check('V4 rating_avg = 4.00, count 1', rating_avg = 4.00 AND rating_count = 1,
                            format('avg=%s count=%s', rating_avg, rating_count)) FROM restaurants WHERE restaurant_id = r;

  -- deliver order 2 with the SAME rider -> proves the rider really was freed
  PERFORM pg_temp.tst_expect('setup: order 2 -> accepted', format(set_status, 'accepted', o2));
  got_rider := pg_temp.tst_expect('F2 freed rider can be assigned again', format('SELECT assign_rider(%s)', o2));
  PERFORM pg_temp.tst_check('F3 it was the same test rider', got_rider = rider, CASE WHEN got_rider = rider THEN 'same rider' ELSE 'another rider' END);
  PERFORM pg_temp.tst_expect('setup: order 2 -> preparing', format(set_status, 'preparing', o2));
  PERFORM pg_temp.tst_expect('setup: order 2 -> ready', format(set_status, 'ready', o2));
  PERFORM pg_temp.tst_expect('setup: order 2 -> picked_up', format(set_status, 'picked_up', o2));
  PERFORM pg_temp.tst_expect('setup: order 2 -> delivered', format(set_status, 'delivered', o2));

  PERFORM pg_temp.tst_expect('V5 review order 2 with 2 stars', format('INSERT INTO reviews (order_id, rating) VALUES (%s, 2)', o2));
  PERFORM pg_temp.tst_check('V6 rating_avg = 3.00, count 2  ((4+2)/2)', rating_avg = 3.00 AND rating_count = 2,
                            format('avg=%s count=%s', rating_avg, rating_count)) FROM restaurants WHERE restaurant_id = r;
  PERFORM pg_temp.tst_expect('V7 edit review 2: 2 -> 5 stars', format('UPDATE reviews SET rating = 5 WHERE order_id = %s', o2));
  PERFORM pg_temp.tst_check('V8 rating_avg = 4.50 after edit', rating_avg = 4.50 AND rating_count = 2,
                            format('avg=%s count=%s', rating_avg, rating_count)) FROM restaurants WHERE restaurant_id = r;
  PERFORM pg_temp.tst_expect('V9 delete review 2', format('DELETE FROM reviews WHERE order_id = %s', o2));
  PERFORM pg_temp.tst_check('V10 rating_avg back to 4.00, count 1', rating_avg = 4.00 AND rating_count = 1,
                            format('avg=%s count=%s', rating_avg, rating_count)) FROM restaurants WHERE restaurant_id = r;

  -- ============================================================== ORDER 3: cancellation path
  o3 := pg_temp.tst_expect('setup: place order 3 (card)', format(place, 'card'));
  PERFORM pg_temp.tst_expect('setup: order 3 -> accepted', format(set_status, 'accepted', o3));
  PERFORM pg_temp.tst_expect('C1 accepted -> cancelled', format(set_status, 'cancelled', o3));
  PERFORM pg_temp.tst_check('C2 cancelled_at set, card payment refunded', o.cancelled_at IS NOT NULL AND p.status = 'refunded',
                            format('cancelled_at=%s payment=%s', o.cancelled_at, p.status))
     FROM orders o JOIN payments p USING (order_id) WHERE order_id = o3;
  PERFORM pg_temp.tst_check('C3 history placed -> accepted -> cancelled',
                            STRING_AGG(format('%s->%s', old_status, new_status), ',' ORDER BY history_id) = '->placed,placed->accepted,accepted->cancelled',
                            STRING_AGG(format('%s->%s', old_status, new_status), ',' ORDER BY history_id))
     FROM order_status_history WHERE order_id = o3;
  PERFORM pg_temp.tst_expect('X6 cancelled is final (cancelled -> accepted)', format(set_status, 'accepted', o3), 'Illegal status change: cancelled -> accepted');
  PERFORM pg_temp.tst_expect('X7 old value ''confirmed'' is not in the ENUM any more', format(set_status, 'confirmed', o3), '[22P02] invalid input value for enum order_status');
  -- Phone numbers must be Pakistani mobiles 03XX-XXXXXXX (CHECK, SQLSTATE 23514)
  PERFORM pg_temp.tst_expect('X8 rider phone in another format is rejected (CHECK)',
    'INSERT INTO riders (full_name, phone, lat, lng) VALUES (''TST Bad Phone'', ''+1-555-000-0004'', 31.95, 74.75)', 'chk_riders_phone');
  PERFORM pg_temp.tst_expect('X9 customer phone without the dash is rejected (CHECK)',
    format('UPDATE users SET phone = ''03001234567'' WHERE user_id = %s', c), 'chk_users_phone');
  -- Money is whole Pakistani rupees (CHECK)
  PERFORM pg_temp.tst_expect('X10 menu price with paisa (Rs 649.50) is rejected (CHECK)',
    format('UPDATE menu_items SET price = 649.50 WHERE restaurant_id = %s', r), 'chk_menu_items_price');
  PERFORM pg_temp.tst_expect('X11 promo with a fractional flat value is rejected (CHECK)',
    'INSERT INTO promotions (code, discount_type, discount_value, valid_from, valid_to) VALUES (''TST_FRAC'', ''flat'', 150.50, now(), now() + INTERVAL ''1 day'')', 'chk_promotions_value');

  -- The generator's bypass: switched on it lets an illegal change through, and after the
  -- setting is cleared the rules are back.
  PERFORM set_config('app.loading_history', '1', true);
  PERFORM pg_temp.tst_expect('X12a history-load bypass on: any status change is accepted', format(set_status, 'ready', o3));
  PERFORM set_config('app.loading_history', '', true);
  PERFORM pg_temp.tst_expect('X12b bypass off again: rules apply', format(set_status, 'placed', o3), 'Illegal status change: ready -> placed');
END $$;

-- ---------------------------------------------------------------- report
SELECT n, result, test_name, expected, actual FROM tst_results ORDER BY n;
SELECT COUNT(*) FILTER (WHERE result = 'PASS') AS passed,
       COUNT(*) FILTER (WHERE result = 'FAIL') AS failed, COUNT(*) AS total FROM tst_results;
ROLLBACK;
