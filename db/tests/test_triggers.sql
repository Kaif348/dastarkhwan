-- =============================================================================
-- Tests for the triggers in db/triggers.sql (and assign_rider along the way).
-- Run: mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/test_triggers.sql
--
-- Self-contained: same helper procedures and "TST" fixture convention as
-- test_place_order.sql. Fixtures sit ~45 km outside the generated city, so the
-- test rider is guaranteed to be the nearest one for assign_rider.
-- =============================================================================
USE food_delivery;
-- Pakistan time (PKT = UTC+5, no daylight saving), the same clock the API sessions use.
SET time_zone = '+05:00';

DELIMITER $$

-- tst_expect: run one SQL statement and record whether it behaved as expected.
--   p_expect NULL        -> the statement must succeed
--   p_expect 'some text' -> the statement must fail with a message containing it
DROP PROCEDURE IF EXISTS tst_expect $$
CREATE PROCEDURE tst_expect(IN p_name VARCHAR(80), IN p_sql TEXT, IN p_expect VARCHAR(200))
BEGIN
  DECLARE v_err TEXT DEFAULT NULL;
  DECLARE v_tmp TEXT;
  DECLARE v_no  INT;
  -- CONTINUE handler: catch the problem, keep the FIRST message, carry on.
  -- SQLWARNING is needed too: strict-mode data errors such as 1265 "Data
  -- truncated" (bad ENUM value) carry SQLSTATE 01000, which is the warning class.
  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION, SQLWARNING
  BEGIN
    GET DIAGNOSTICS CONDITION 1 v_tmp = MESSAGE_TEXT, v_no = MYSQL_ERRNO;
    IF v_err IS NULL THEN SET v_err = IF(v_no = 1644, v_tmp, CONCAT('[', v_no, '] ', v_tmp)); END IF;
  END;
  SET @tst_sql = p_sql;
  PREPARE tst_stmt FROM @tst_sql;
  EXECUTE tst_stmt;
  DEALLOCATE PREPARE tst_stmt;
  INSERT INTO tst_results (test_name, expected, actual, result)
  VALUES (p_name, COALESCE(p_expect, 'success'), COALESCE(v_err, 'success'),
          IF(IF(p_expect IS NULL, v_err IS NULL, v_err LIKE CONCAT('%', p_expect, '%')), 'PASS', 'FAIL'));
END $$

-- tst_check: record a boolean assertion about the database state.
DROP PROCEDURE IF EXISTS tst_check $$
CREATE PROCEDURE tst_check(IN p_name VARCHAR(80), IN p_ok BOOLEAN, IN p_actual VARCHAR(200))
BEGIN
  INSERT INTO tst_results (test_name, expected, actual, result)
  VALUES (p_name, 'condition true', COALESCE(p_actual, 'NULL'), IF(p_ok, 'PASS', 'FAIL'));
END $$

-- tst_cleanup: remove every fixture row (children first; most cascade).
DROP PROCEDURE IF EXISTS tst_cleanup $$
CREATE PROCEDURE tst_cleanup()
BEGIN
  -- free any rider still held by an unfinished fixture order
  UPDATE riders r
    JOIN orders o    ON o.rider_id = r.rider_id
    JOIN users c ON c.user_id = o.customer_id
     SET r.status = 'available'
   WHERE c.email LIKE '%@tests.invalid'
     AND o.status NOT IN ('delivered', 'cancelled') AND r.status = 'busy';
  DELETE o FROM orders o JOIN users c ON c.user_id = o.customer_id
   WHERE c.email LIKE '%@tests.invalid';              -- items, history, payments, reviews cascade
  DELETE FROM promotions  WHERE code LIKE 'TST\_%';
  DELETE FROM restaurants WHERE name LIKE 'TST %';     -- menu_items cascade
  DELETE FROM riders      WHERE full_name LIKE 'TST %';
  DELETE FROM users       WHERE email LIKE '%@tests.invalid';   -- addresses cascade
END $$

DELIMITER ;

-- ---------------------------------------------------------------- fixtures
CALL tst_cleanup();
DROP TEMPORARY TABLE IF EXISTS tst_results;
CREATE TEMPORARY TABLE tst_results (
  n INT AUTO_INCREMENT PRIMARY KEY, test_name VARCHAR(80), expected VARCHAR(200),
  actual VARCHAR(200), result CHAR(4));

INSERT INTO users (full_name, email, phone, role) VALUES ('TST Customer', 'trg.customer@tests.invalid', '0300-0000002', 'customer');
SET @c = LAST_INSERT_ID();
INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
VALUES (@c, 'Home', '2 Test Street', 'Test Area', 31.950000, 74.750000, TRUE);
SET @a = LAST_INSERT_ID();
INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
VALUES ('TST Trigger Kitchen', 'Test Area', 31.955000, 74.755000, '00:00', '00:00', 0.00);
SET @r = LAST_INSERT_ID();
INSERT INTO menu_items (restaurant_id, name, category_id, price) VALUES (@r, 'TST Meal', 1, 650.00);
SET @cart = JSON_ARRAY(JSON_OBJECT('item_id', LAST_INSERT_ID()));
-- Rider standing exactly at the restaurant -> distance 0 -> picked first.
INSERT INTO riders (full_name, phone, vehicle, status, lat, lng)
VALUES ('TST Rider', '0300-0000003', 'scooter', 'available', 31.955000, 74.755000);
SET @rider = LAST_INSERT_ID();

-- ================================================================ ORDER 1: happy path
CALL tst_expect('setup: place order 1 (cash)',
  'CALL place_order(@c, @r, @a, @cart, NULL, ''cash'', @o1)', NULL);

-- ---- illegal jumps are rejected
CALL tst_expect('X1 illegal jump placed -> delivered',
  'UPDATE orders SET status = ''delivered'' WHERE order_id = @o1', 'Illegal status change: placed -> delivered');
CALL tst_expect('X2 illegal jump placed -> picked_up',
  'UPDATE orders SET status = ''picked_up'' WHERE order_id = @o1', 'Illegal status change: placed -> picked_up');
CALL tst_check('X3 rejected updates changed nothing',
  (SELECT o.status = 'placed' AND (SELECT COUNT(*) FROM order_status_history h WHERE h.order_id = o.order_id) = 1
     FROM orders o WHERE o.order_id = @o1),
  (SELECT CONCAT('status=', o.status, ', history rows=', (SELECT COUNT(*) FROM order_status_history h WHERE h.order_id = o.order_id))
     FROM orders o WHERE o.order_id = @o1));

-- ---- pretend the order was placed 37 minutes ago (status unchanged -> trigger lets it through)
CALL tst_expect('setup: back-date placed_at by 37 min',
  'UPDATE orders SET placed_at = NOW() - INTERVAL 37 MINUTE WHERE order_id = @o1', NULL);

CALL tst_expect('L1 placed -> accepted',   'UPDATE orders SET status = ''accepted'' WHERE order_id = @o1', NULL);
CALL tst_expect('L2 accepted -> preparing', 'UPDATE orders SET status = ''preparing'' WHERE order_id = @o1', NULL);
CALL tst_expect('X4a illegal skip preparing -> picked_up',
  'UPDATE orders SET status = ''picked_up'' WHERE order_id = @o1', 'Illegal status change: preparing -> picked_up');
CALL tst_expect('L2b preparing -> ready', 'UPDATE orders SET status = ''ready'' WHERE order_id = @o1', NULL);
CALL tst_expect('X4 picked_up with no rider is rejected',
  'UPDATE orders SET status = ''picked_up'' WHERE order_id = @o1', 'no rider assigned');

CALL tst_expect('L3 assign_rider', 'CALL assign_rider(@o1, @got_rider)', NULL);
CALL tst_check('R1 nearest (test) rider assigned and marked busy',
  (SELECT o.rider_id = @rider AND @got_rider = @rider AND r.status = 'busy'
     FROM orders o JOIN riders r ON r.rider_id = o.rider_id WHERE o.order_id = @o1),
  (SELECT CONCAT('rider ', r.rider_id, ' status=', r.status) FROM orders o JOIN riders r ON r.rider_id = o.rider_id WHERE o.order_id = @o1));
CALL tst_expect('R2 second assign_rider on same order refused',
  'CALL assign_rider(@o1, @got_rider)', 'already has rider');

CALL tst_expect('L4 ready -> picked_up', 'UPDATE orders SET status = ''picked_up'' WHERE order_id = @o1', NULL);
CALL tst_expect('L5 picked_up -> delivered', 'UPDATE orders SET status = ''delivered'' WHERE order_id = @o1', NULL);

-- ---- what the triggers filled in
CALL tst_check('D1 delivered_at set by trigger',
  (SELECT delivered_at IS NOT NULL AND delivered_at >= placed_at FROM orders WHERE order_id = @o1),
  (SELECT CONCAT('placed=', placed_at, ' delivered=', IFNULL(delivered_at, 'NULL')) FROM orders WHERE order_id = @o1));
CALL tst_check('D2 actual_minutes computed = 37',
  (SELECT actual_minutes BETWEEN 37 AND 38 FROM orders WHERE order_id = @o1),
  (SELECT CONCAT('actual_minutes=', IFNULL(actual_minutes, 'NULL')) FROM orders WHERE order_id = @o1));
CALL tst_check('H1 history has all 6 steps in order',
  (SELECT GROUP_CONCAT(CONCAT(IFNULL(old_status, ''), '->', new_status) ORDER BY history_id)
          = '->placed,placed->accepted,accepted->preparing,preparing->ready,ready->picked_up,picked_up->delivered'
     FROM order_status_history WHERE order_id = @o1),
  (SELECT GROUP_CONCAT(CONCAT(IFNULL(old_status, ''), '->', new_status) ORDER BY history_id)
     FROM order_status_history WHERE order_id = @o1));
CALL tst_check('H2 last history time = delivered_at',
  (SELECT MAX(h.changed_at) = MAX(o.delivered_at)
     FROM order_status_history h JOIN orders o ON o.order_id = h.order_id WHERE h.order_id = @o1),
  (SELECT CONCAT('last change=', MAX(changed_at)) FROM order_status_history WHERE order_id = @o1));
CALL tst_check('F1 rider freed (available again)',
  (SELECT status = 'available' FROM riders WHERE rider_id = @rider),
  (SELECT CONCAT('rider status=', status) FROM riders WHERE rider_id = @rider));
CALL tst_check('P1 cash payment settled on delivery',
  (SELECT p.status = 'paid' AND p.paid_at = o.delivered_at FROM payments p JOIN orders o ON o.order_id = p.order_id WHERE p.order_id = @o1),
  (SELECT CONCAT(method, ' ', status, ' paid_at=', IFNULL(paid_at, 'NULL')) FROM payments WHERE order_id = @o1));
CALL tst_expect('X5 delivered is final (delivered -> cancelled)',
  'UPDATE orders SET status = ''cancelled'' WHERE order_id = @o1', 'Illegal status change: delivered -> cancelled');

-- ================================================================ reviews + rating_avg
CALL tst_expect('setup: place order 2', 'CALL place_order(@c, @r, @a, @cart, NULL, ''card'', @o2)', NULL);
CALL tst_expect('V1 review of undelivered order rejected',
  'INSERT INTO reviews (order_id, rating) VALUES (@o2, 5)', 'Only delivered orders can be reviewed');
CALL tst_check('V2 rating cache empty before any review',
  (SELECT rating_avg IS NULL AND rating_count = 0 FROM restaurants WHERE restaurant_id = @r),
  (SELECT CONCAT('avg=', IFNULL(rating_avg, 'NULL'), ' count=', rating_count) FROM restaurants WHERE restaurant_id = @r));

CALL tst_expect('V3 review order 1 with 4 stars', 'INSERT INTO reviews (order_id, rating) VALUES (@o1, 4)', NULL);
CALL tst_check('V4 rating_avg = 4.00, count 1',
  (SELECT rating_avg = 4.00 AND rating_count = 1 FROM restaurants WHERE restaurant_id = @r),
  (SELECT CONCAT('avg=', IFNULL(rating_avg, 'NULL'), ' count=', rating_count) FROM restaurants WHERE restaurant_id = @r));

-- deliver order 2 with the SAME rider -> proves the rider really was freed
CALL tst_expect('setup: order 2 -> accepted', 'UPDATE orders SET status = ''accepted'' WHERE order_id = @o2', NULL);
CALL tst_expect('F2 freed rider can be assigned again', 'CALL assign_rider(@o2, @got_rider)', NULL);
CALL tst_check('F3 it was the same test rider', (@got_rider = @rider), CONCAT('got rider ', IFNULL(@got_rider, 'NULL')));
CALL tst_expect('setup: order 2 -> preparing', 'UPDATE orders SET status = ''preparing'' WHERE order_id = @o2', NULL);
CALL tst_expect('setup: order 2 -> ready', 'UPDATE orders SET status = ''ready'' WHERE order_id = @o2', NULL);
CALL tst_expect('setup: order 2 -> picked_up', 'UPDATE orders SET status = ''picked_up'' WHERE order_id = @o2', NULL);
CALL tst_expect('setup: order 2 -> delivered', 'UPDATE orders SET status = ''delivered'' WHERE order_id = @o2', NULL);

CALL tst_expect('V5 review order 2 with 2 stars', 'INSERT INTO reviews (order_id, rating) VALUES (@o2, 2)', NULL);
CALL tst_check('V6 rating_avg = 3.00, count 2  ((4+2)/2)',
  (SELECT rating_avg = 3.00 AND rating_count = 2 FROM restaurants WHERE restaurant_id = @r),
  (SELECT CONCAT('avg=', IFNULL(rating_avg, 'NULL'), ' count=', rating_count) FROM restaurants WHERE restaurant_id = @r));
CALL tst_expect('V7 edit review 2: 2 -> 5 stars', 'UPDATE reviews SET rating = 5 WHERE order_id = @o2', NULL);
CALL tst_check('V8 rating_avg = 4.50 after edit',
  (SELECT rating_avg = 4.50 AND rating_count = 2 FROM restaurants WHERE restaurant_id = @r),
  (SELECT CONCAT('avg=', IFNULL(rating_avg, 'NULL'), ' count=', rating_count) FROM restaurants WHERE restaurant_id = @r));
CALL tst_expect('V9 delete review 2', 'DELETE FROM reviews WHERE order_id = @o2', NULL);
CALL tst_check('V10 rating_avg back to 4.00, count 1',
  (SELECT rating_avg = 4.00 AND rating_count = 1 FROM restaurants WHERE restaurant_id = @r),
  (SELECT CONCAT('avg=', IFNULL(rating_avg, 'NULL'), ' count=', rating_count) FROM restaurants WHERE restaurant_id = @r));

-- ================================================================ ORDER 3: cancellation path
CALL tst_expect('setup: place order 3 (card)', 'CALL place_order(@c, @r, @a, @cart, NULL, ''card'', @o3)', NULL);
CALL tst_expect('setup: order 3 -> accepted', 'UPDATE orders SET status = ''accepted'' WHERE order_id = @o3', NULL);
CALL tst_expect('C1 accepted -> cancelled', 'UPDATE orders SET status = ''cancelled'' WHERE order_id = @o3', NULL);
CALL tst_check('C2 cancelled_at set, card payment refunded',
  (SELECT o.cancelled_at IS NOT NULL AND p.status = 'refunded' FROM orders o JOIN payments p ON p.order_id = o.order_id WHERE o.order_id = @o3),
  (SELECT CONCAT('cancelled_at=', IFNULL(o.cancelled_at, 'NULL'), ' payment=', p.status) FROM orders o JOIN payments p ON p.order_id = o.order_id WHERE o.order_id = @o3));
CALL tst_check('C3 history placed -> accepted -> cancelled',
  (SELECT GROUP_CONCAT(CONCAT(IFNULL(old_status, ''), '->', new_status) ORDER BY history_id)
          = '->placed,placed->accepted,accepted->cancelled' FROM order_status_history WHERE order_id = @o3),
  (SELECT GROUP_CONCAT(CONCAT(IFNULL(old_status, ''), '->', new_status) ORDER BY history_id) FROM order_status_history WHERE order_id = @o3));
CALL tst_expect('X6 cancelled is final (cancelled -> accepted)',
  'UPDATE orders SET status = ''accepted'' WHERE order_id = @o3', 'Illegal status change: cancelled -> accepted');
CALL tst_expect('X7 old value ''confirmed'' is not in the ENUM any more',
  'UPDATE orders SET status = ''confirmed'' WHERE order_id = @o3', '[1265]');
-- Phone numbers must be Pakistani mobiles 03XX-XXXXXXX (CHECK, error 3819)
CALL tst_expect('X8 rider phone in another format is rejected (CHECK)',
  'INSERT INTO riders (full_name, phone, lat, lng) VALUES (''TST Bad Phone'', ''+1-555-000-0004'', 31.95, 74.75)', '[3819]');
CALL tst_expect('X9 customer phone without the dash is rejected (CHECK)',
  'UPDATE users SET phone = ''03001234567'' WHERE user_id = @c', '[3819]');
-- Money is whole Pakistani rupees (CHECK, error 3819)
CALL tst_expect('X10 menu price with paisa (Rs 649.50) is rejected (CHECK)',
  'UPDATE menu_items SET price = 649.50 WHERE restaurant_id = @r', '[3819]');
CALL tst_expect('X11 promo with a fractional flat value is rejected (CHECK)',
  'INSERT INTO promotions (code, discount_type, discount_value, valid_from, valid_to) VALUES (''TST_FRAC'', ''flat'', 150.50, NOW(), NOW() + INTERVAL 1 DAY)', '[3819]');

-- ---------------------------------------------------------------- report
SELECT n, result, test_name, expected, actual FROM tst_results ORDER BY n;
SELECT SUM(result = 'PASS') AS passed, SUM(result = 'FAIL') AS failed, COUNT(*) AS total FROM tst_results;

-- ---------------------------------------------------------------- teardown
CALL tst_cleanup();
DROP PROCEDURE tst_expect;
DROP PROCEDURE tst_check;
DROP PROCEDURE tst_cleanup;
