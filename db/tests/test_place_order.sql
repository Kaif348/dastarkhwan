-- =============================================================================
-- Tests for place_order.
-- Run: mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/test_place_order.sql
--
-- Self-contained: creates its own "TST" fixtures (far outside the generated
-- city, so they never mix with real data), runs every case, prints a
-- PASS/FAIL table, then deletes the fixtures again.
-- =============================================================================
USE food_delivery;
-- Pakistan time (PKT = UTC+5, no daylight saving), the same clock the API sessions use.
SET time_zone = '+05:00';

DELIMITER $$

-- tst_expect: run one SQL statement and record whether it behaved as expected.
--   p_expect NULL       -> the statement must succeed
--   p_expect 'some text'-> the statement must fail with a message containing it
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

INSERT INTO users (full_name, email, phone, role) VALUES ('TST Customer', 'po.customer@tests.invalid', '0300-0000001', 'customer');
SET @c = LAST_INSERT_ID();
INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
VALUES (@c, 'Home', '1 Test Street', 'Test Area', 31.900000, 74.700000, TRUE);
SET @a = LAST_INSERT_ID();

-- Open 24h (opens = closes), minimum order Rs 1,000. All money is whole rupees.
INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
VALUES ('TST Open Kitchen', 'Test Area', 31.905000, 74.705000, '00:00', '00:00', 1000.00);
SET @r_open = LAST_INSERT_ID();

-- Opens 1h from now, closes 2h from now -> closed right now, whatever the clock says.
INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
VALUES ('TST Closed Kitchen', 'Test Area', 31.905000, 74.705000,
        SEC_TO_TIME(MOD(TIME_TO_SEC(CURTIME()) + 3600, 86400)),
        SEC_TO_TIME(MOD(TIME_TO_SEC(CURTIME()) + 7200, 86400)), 0.00);
SET @r_closed = LAST_INSERT_ID();

INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available) VALUES (@r_open, 'TST Main', 1, 800.00, TRUE);
SET @i_main = LAST_INSERT_ID();
INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available) VALUES (@r_open, 'TST Side', 2, 300.00, TRUE);
SET @i_side = LAST_INSERT_ID();
INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available) VALUES (@r_open, 'TST Sold Out', 1, 500.00, FALSE);
SET @i_off = LAST_INSERT_ID();
INSERT INTO menu_items (restaurant_id, name, category_id, price, is_available) VALUES (@r_closed, 'TST Other Main', 1, 900.00, TRUE);
SET @i_other = LAST_INSERT_ID();

-- a staff account (not a customer) to prove place_order checks the role
INSERT INTO users (full_name, email, password_hash, role)
VALUES ('TST Admin', 'po.admin@tests.invalid', REPEAT('x', 60), 'admin');
SET @u_admin = LAST_INSERT_ID();

INSERT INTO promotions (code, restaurant_id, discount_type, discount_value, max_discount, min_order, valid_from, valid_to, usage_limit, times_used)
VALUES ('TST_OK',      @r_open, 'percent', 10, 500.00, 0.00, NOW() - INTERVAL 1 DAY,  NOW() + INTERVAL 30 DAY, NULL, 0),
       ('TST_EXPIRED', NULL,    'percent', 10, NULL, 0.00, NOW() - INTERVAL 30 DAY, NOW() - INTERVAL 1 DAY,  NULL, 0),
       ('TST_ONCE',    NULL,    'flat',   200, NULL, 0.00, NOW() - INTERVAL 1 DAY,  NOW() + INTERVAL 30 DAY, 1,    0);

-- Carts as JSON (user variables, so the SQL strings below stay readable).
SET @cart_ok      = JSON_ARRAY(JSON_OBJECT('item_id', @i_main, 'qty', 1), JSON_OBJECT('item_id', @i_side));  -- Rs 1,100
SET @cart_closed  = JSON_ARRAY(JSON_OBJECT('item_id', @i_other, 'qty', 2));
SET @cart_foreign = JSON_ARRAY(JSON_OBJECT('item_id', @i_main), JSON_OBJECT('item_id', @i_other));
SET @cart_off     = JSON_ARRAY(JSON_OBJECT('item_id', @i_main), JSON_OBJECT('item_id', @i_side), JSON_OBJECT('item_id', @i_off));
SET @cart_small   = JSON_ARRAY(JSON_OBJECT('item_id', @i_side));                                            -- Rs 300

-- ---------------------------------------------------------------- cases
-- T1 success (with a valid 10% promo)
CALL tst_expect('T1 success: valid order + promo',
  'CALL place_order(@c, @r_open, @a, @cart_ok, ''TST_OK'', ''card'', @o1)', NULL);
CALL tst_check('T1a order row created as placed',
  (SELECT status = 'placed' FROM orders WHERE order_id = @o1),
  (SELECT CONCAT('order ', order_id, ' status=', status) FROM orders WHERE order_id = @o1));
CALL tst_check('T1b subtotal Rs 1,100, discount Rs 110, total = sub - disc + fee',
  (SELECT subtotal = 1100 AND discount = 110 AND total = subtotal - discount + delivery_fee FROM orders WHERE order_id = @o1),
  (SELECT CONCAT('sub=', subtotal, ' disc=', discount, ' fee=', delivery_fee, ' total=', total, ' km=', distance_km) FROM orders WHERE order_id = @o1));
CALL tst_check('T1h fee = Rs 50 + Rs 15/km, rounded to whole rupees',
  (SELECT delivery_fee = ROUND(50 + 15 * distance_km) AND delivery_fee = ROUND(delivery_fee)
          AND total = ROUND(total) FROM orders WHERE order_id = @o1),
  (SELECT CONCAT('fee=', delivery_fee, ' for ', distance_km, ' km') FROM orders WHERE order_id = @o1));
CALL tst_check('T1c 2 line items with price snapshot',
  (SELECT COUNT(*) = 2 AND SUM(quantity * unit_price) = 1100 FROM order_items WHERE order_id = @o1),
  (SELECT CONCAT(COUNT(*), ' items, sum=', SUM(quantity * unit_price)) FROM order_items WHERE order_id = @o1));
CALL tst_check('T1d card payment recorded as paid',
  (SELECT status = 'paid' AND amount = (SELECT total FROM orders WHERE order_id = @o1) FROM payments WHERE order_id = @o1),
  (SELECT CONCAT(method, ' ', status, ' ', amount) FROM payments WHERE order_id = @o1));
CALL tst_check('T1e promo usage incremented to 1',
  (SELECT times_used = 1 FROM promotions WHERE code = 'TST_OK'),
  (SELECT CONCAT('times_used=', times_used) FROM promotions WHERE code = 'TST_OK'));
CALL tst_check('T1g promo_redemption row written for the order',
  (SELECT COUNT(*) = 1 FROM promo_redemption r JOIN promotions p ON p.promo_id = r.promo_id
    WHERE r.order_id = @o1 AND p.code = 'TST_OK'),
  (SELECT CONCAT(COUNT(*), ' redemption row(s)') FROM promo_redemption WHERE order_id = @o1));
CALL tst_check('T1f trigger wrote history NULL -> placed',
  (SELECT COUNT(*) = 1 AND MAX(old_status IS NULL AND new_status = 'placed') FROM order_status_history WHERE order_id = @o1),
  (SELECT CONCAT(COUNT(*), ' history row(s)') FROM order_status_history WHERE order_id = @o1));

-- T2 closed restaurant
CALL tst_expect('T2 closed restaurant',
  'CALL place_order(@c, @r_closed, @a, @cart_closed, NULL, ''card'', @ox)', 'Restaurant is closed');

-- T3 item from another restaurant
CALL tst_expect('T3 item from another restaurant',
  'CALL place_order(@c, @r_open, @a, @cart_foreign, NULL, ''card'', @ox)', 'does not belong to this restaurant');

-- T4 unavailable item
CALL tst_expect('T4 unavailable item',
  'CALL place_order(@c, @r_open, @a, @cart_off, NULL, ''card'', @ox)', 'is not available');

-- T5 expired promo
CALL tst_expect('T5 expired promo',
  'CALL place_order(@c, @r_open, @a, @cart_ok, ''TST_EXPIRED'', ''card'', @ox)', 'Promo code has expired');

-- T6 usage_limit reached: first use succeeds (1 of 1), second is refused
CALL tst_expect('T6a single-use promo: first use OK',
  'CALL place_order(@c, @r_open, @a, @cart_ok, ''TST_ONCE'', ''cash'', @o6)', NULL);
CALL tst_expect('T6b single-use promo: second use refused',
  'CALL place_order(@c, @r_open, @a, @cart_ok, ''TST_ONCE'', ''cash'', @ox)', 'usage limit reached');

-- T7 below restaurant minimum
CALL tst_expect('T7 below min order (Rs 300 < Rs 1,000)',
  'CALL place_order(@c, @r_open, @a, @cart_small, NULL, ''card'', @ox)', 'Subtotal Rs 300 is below the restaurant minimum of Rs 1,000');

-- T9 only a customer can order (orders.customer_id references users; the FK
--    cannot check the role, so place_order does)
CALL tst_expect('T9 a non-customer user cannot place an order',
  'CALL place_order(@u_admin, @r_open, @a, @cart_ok, NULL, ''card'', @ox)', 'Customer not found');

-- T8 atomicity: the 6 failed calls left nothing behind
CALL tst_check('T8a only the 2 successful orders exist',
  (SELECT COUNT(*) = 2 FROM orders WHERE customer_id = @c),
  (SELECT CONCAT(COUNT(*), ' orders for test customer') FROM orders WHERE customer_id = @c));
CALL tst_check('T8c exactly 2 redemptions (no redemption for failed calls)',
  (SELECT COUNT(*) = 2 FROM promo_redemption r JOIN orders o ON o.order_id = r.order_id WHERE o.customer_id = @c),
  (SELECT CONCAT(COUNT(*), ' redemption(s)') FROM promo_redemption r JOIN orders o ON o.order_id = r.order_id WHERE o.customer_id = @c));
CALL tst_check('T8b failed promo attempts did not consume uses',
  (SELECT SUM(IF(code = 'TST_OK', times_used = 1, 0)) + SUM(IF(code = 'TST_ONCE', times_used = 1, 0))
        + SUM(IF(code = 'TST_EXPIRED', times_used = 0, 0)) = 3 FROM promotions WHERE code LIKE 'TST\_%'),
  (SELECT GROUP_CONCAT(CONCAT(code, '=', times_used) ORDER BY code) FROM promotions WHERE code LIKE 'TST\_%'));

-- ---------------------------------------------------------------- report
SELECT n, result, test_name, expected, actual FROM tst_results ORDER BY n;
SELECT SUM(result = 'PASS') AS passed, SUM(result = 'FAIL') AS failed, COUNT(*) AS total FROM tst_results;

-- ---------------------------------------------------------------- teardown
CALL tst_cleanup();
DROP PROCEDURE tst_expect;
DROP PROCEDURE tst_check;
DROP PROCEDURE tst_cleanup;
