-- =============================================================================
-- Food Delivery - stored functions and procedures
-- Load order: schema.sql -> (generate_data.py) -> procedures.sql -> triggers.sql
-- Re-runnable: every routine is dropped first.
--
-- Errors are raised with SIGNAL SQLSTATE '45000' (= "unhandled user-defined
-- exception") and a readable MESSAGE_TEXT, so the Node server can show it.
-- =============================================================================
USE food_delivery;

DELIMITER $$

-- -----------------------------------------------------------------------------
-- fn_distance_km: great-circle (haversine) distance between two lat/lng points.
-- Same formula as data/generate_data.py, so new orders match the history.
-- DETERMINISTIC + NO SQL: same inputs always give the same result and no table
-- is read, which lets MySQL accept it with binary logging on.
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS fn_distance_km $$
CREATE FUNCTION fn_distance_km(lat1 DECIMAL(9,6), lng1 DECIMAL(9,6),
                               lat2 DECIMAL(9,6), lng2 DECIMAL(9,6))
RETURNS DECIMAL(6,2)
DETERMINISTIC NO SQL
BEGIN
  RETURN ROUND(2 * 6371 * ASIN(SQRT(
           POW(SIN(RADIANS(lat2 - lat1) / 2), 2) +
           COS(RADIANS(lat1)) * COS(RADIANS(lat2)) * POW(SIN(RADIANS(lng2 - lng1) / 2), 2))), 2);
END $$

-- -----------------------------------------------------------------------------
-- fn_is_open: is a restaurant with these hours open at time t?
--   opens = closes -> open 24 hours
--   opens < closes -> same-day window   [opens, closes)
--   opens > closes -> crosses midnight  [opens, 24:00) or [00:00, closes)
-- -----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS fn_is_open $$
CREATE FUNCTION fn_is_open(p_opens TIME, p_closes TIME, p_t TIME)
RETURNS BOOLEAN
DETERMINISTIC NO SQL
BEGIN
  IF p_opens = p_closes THEN
    RETURN TRUE;
  ELSEIF p_opens < p_closes THEN
    RETURN p_t >= p_opens AND p_t < p_closes;
  ELSE
    RETURN p_t >= p_opens OR p_t < p_closes;
  END IF;
END $$

-- -----------------------------------------------------------------------------
-- check_promo: apply every promo-code rule for a cart subtotal at a restaurant.
-- Returns the promo id and the discount, or SIGNALs a readable reason.
-- Used by place_order (inside its transaction) and by the API endpoint
-- POST /api/promos/validate (on its own), so the rules exist in ONE place.
-- Read-only: it does NOT consume a use; place_order does that.
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS check_promo $$
CREATE PROCEDURE check_promo(
  IN  p_code           VARCHAR(30),
  IN  p_restaurant_id  INT UNSIGNED,
  IN  p_subtotal       DECIMAL(10,2),
  OUT p_promo_id       INT UNSIGNED,
  OUT p_discount       DECIMAL(10,2))
BEGIN
  DECLARE v_msg      VARCHAR(128);
  DECLARE v_id       INT UNSIGNED;
  DECLARE v_rest     INT UNSIGNED;
  DECLARE v_type     VARCHAR(10);
  DECLARE v_value    DECIMAL(10,2);
  DECLARE v_max      DECIMAL(10,2);
  DECLARE v_min      DECIMAL(10,2);
  DECLARE v_from     DATETIME;
  DECLARE v_to       DATETIME;
  DECLARE v_limit    INT UNSIGNED;
  DECLARE v_used     INT UNSIGNED;
  DECLARE v_active   BOOLEAN;

  SET p_promo_id = NULL, p_discount = 0.00;

  -- 1. read the promo row and lock it (FOR UPDATE). In a transaction the lock
  --    lasts until COMMIT; in autocommit mode it ends with this statement.
  SELECT promo_id, restaurant_id, discount_type, discount_value, max_discount, min_order,
         valid_from, valid_to, usage_limit, times_used, is_active
    INTO v_id, v_rest, v_type, v_value, v_max, v_min, v_from, v_to, v_limit, v_used, v_active
    FROM promotions WHERE code = p_code
     FOR UPDATE;

  -- 2. each rule gives its own message so the user knows what went wrong.
  IF v_id IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Promo code not found';
  END IF;
  IF NOT v_active THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Promo code is not active';
  END IF;
  IF NOW() < v_from THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Promo code is not valid yet';
  END IF;
  IF NOW() >= v_to THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Promo code has expired';
  END IF;
  IF v_rest IS NOT NULL AND v_rest <> p_restaurant_id THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Promo code is not valid at this restaurant';
  END IF;
  IF v_limit IS NOT NULL AND v_used >= v_limit THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Promo code usage limit reached';
  END IF;
  IF p_subtotal < v_min THEN
    SET v_msg = CONCAT('Subtotal Rs ', FORMAT(p_subtotal, 0), ' is below the promo minimum of Rs ', FORMAT(v_min, 0));
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- 3. discount: percent is capped by max_discount; flat never exceeds the subtotal.
  IF v_type = 'percent' THEN
    SET p_discount = ROUND(p_subtotal * v_value / 100);        -- whole rupees
    IF v_max IS NOT NULL THEN
      SET p_discount = LEAST(p_discount, v_max);
    END IF;
  ELSE
    SET p_discount = LEAST(v_value, p_subtotal);
  END IF;
  SET p_promo_id = v_id;
END $$

-- -----------------------------------------------------------------------------
-- place_order: validate and create an order atomically.
--
--   CALL place_order(customer_id, restaurant_id, address_id,
--                    '[{"item_id": 12, "qty": 2}, {"item_id": 15}]',   -- qty defaults to 1
--                    'WELCOME10' or NULL, 'card'|'cash'|'wallet', @order_id);
--
-- Either everything is written (order + items + payment + promo usage +
-- history row via trigger) or nothing is: any error rolls the whole
-- transaction back and is re-raised to the caller.
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS place_order $$
CREATE PROCEDURE place_order(
  IN  p_customer_id    INT UNSIGNED,
  IN  p_restaurant_id  INT UNSIGNED,
  IN  p_address_id     INT UNSIGNED,
  IN  p_items          JSON,
  IN  p_promo_code     VARCHAR(30),
  IN  p_payment_method VARCHAR(10),
  OUT p_order_id       INT UNSIGNED)
BEGIN
  -- Local variables (DECLAREs must come first in a MySQL block).
  DECLARE v_now        DATETIME DEFAULT NOW();   -- one clock reading for the whole order
  DECLARE v_msg        VARCHAR(128);
  DECLARE v_active     BOOLEAN;
  DECLARE v_opens      TIME;
  DECLARE v_closes     TIME;
  DECLARE v_min_order  DECIMAL(10,2);
  DECLARE v_r_lat      DECIMAL(9,6);
  DECLARE v_r_lng      DECIMAL(9,6);
  DECLARE v_a_lat      DECIMAL(9,6);
  DECLARE v_a_lng      DECIMAL(9,6);
  DECLARE v_bad_item   INT UNSIGNED;
  DECLARE v_subtotal   DECIMAL(10,2);
  DECLARE v_discount   DECIMAL(10,2) DEFAULT 0.00;
  DECLARE v_promo_id   INT UNSIGNED DEFAULT NULL;
  DECLARE v_km         DECIMAL(6,2);
  DECLARE v_fee        DECIMAL(10,2);
  DECLARE v_total      DECIMAL(10,2);

  -- Step 0: on ANY error (our SIGNALs or a MySQL error), undo everything,
  -- clean up the scratch table, and pass the original error to the caller.
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    DROP TEMPORARY TABLE IF EXISTS tmp_cart;
    RESIGNAL;
  END;

  SET p_order_id = NULL;

  -- Step 1: cheap argument checks before touching any table.
  IF p_items IS NULL OR JSON_TYPE(p_items) <> 'ARRAY' OR JSON_LENGTH(p_items) = 0 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order must contain at least one item';
  END IF;
  IF p_payment_method IS NULL OR p_payment_method NOT IN ('card', 'cash', 'wallet') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Payment method must be card, cash or wallet';
  END IF;

  START TRANSACTION;

  -- Step 1b: the buyer must be a CUSTOMER. orders.customer_id references users,
  -- and an FK cannot check the role, so this procedure does it (DECISIONS D30).
  IF NOT EXISTS (SELECT 1 FROM users WHERE user_id = p_customer_id AND role = 'customer') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Customer not found';
  END IF;

  -- Step 2: the restaurant must exist, be active, and be open right now.
  SELECT is_active, opens_at, closes_at, min_order, lat, lng
    INTO v_active, v_opens, v_closes, v_min_order, v_r_lat, v_r_lng
    FROM restaurants WHERE restaurant_id = p_restaurant_id;
  IF v_active IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Restaurant not found';
  END IF;
  IF NOT v_active THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Restaurant is not accepting orders';
  END IF;
  IF NOT fn_is_open(v_opens, v_closes, TIME(v_now)) THEN
    SET v_msg = CONCAT('Restaurant is closed (hours ', TIME_FORMAT(v_opens, '%H:%i'),
                       '-', TIME_FORMAT(v_closes, '%H:%i'), ')');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- Step 3: the address must belong to this customer.
  SELECT lat, lng INTO v_a_lat, v_a_lng
    FROM addresses WHERE address_id = p_address_id AND customer_id = p_customer_id;
  IF v_a_lat IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Address not found for this customer';
  END IF;

  -- Step 4: unpack the JSON cart into a temporary table. JSON_TABLE turns the
  -- array into rows. Duplicate item_ids are merged by GROUP BY.
  DROP TEMPORARY TABLE IF EXISTS tmp_cart;
  CREATE TEMPORARY TABLE tmp_cart (
    item_id  INT UNSIGNED NOT NULL PRIMARY KEY,
    quantity INT          NOT NULL
  );
  INSERT INTO tmp_cart (item_id, quantity)
  SELECT jt.item_id, SUM(jt.qty)
    FROM JSON_TABLE(p_items, '$[*]' COLUMNS (
           item_id INT UNSIGNED PATH '$.item_id' ERROR ON EMPTY,
           qty     INT          PATH '$.qty'     DEFAULT '1' ON EMPTY)) AS jt
   GROUP BY jt.item_id;

  IF EXISTS (SELECT 1 FROM tmp_cart WHERE quantity < 1 OR quantity > 50) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Each item quantity must be between 1 and 50';
  END IF;

  -- Step 5: every item must exist AND belong to this restaurant.
  -- LEFT JOIN with the restaurant in the ON clause: a missing match = foreign item.
  SELECT MIN(c.item_id) INTO v_bad_item
    FROM tmp_cart c
    LEFT JOIN menu_items m ON m.item_id = c.item_id AND m.restaurant_id = p_restaurant_id
   WHERE m.item_id IS NULL;
  IF v_bad_item IS NOT NULL THEN
    SET v_msg = CONCAT('Item ', v_bad_item, ' does not belong to this restaurant');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- Step 6: every item must currently be available.
  SELECT MIN(c.item_id) INTO v_bad_item
    FROM tmp_cart c JOIN menu_items m ON m.item_id = c.item_id
   WHERE NOT m.is_available;
  IF v_bad_item IS NOT NULL THEN
    SET v_msg = CONCAT('Item ', v_bad_item, ' is not available right now');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- Step 7: price the cart from the CURRENT menu (never trust prices from the client).
  SELECT SUM(c.quantity * m.price) INTO v_subtotal
    FROM tmp_cart c JOIN menu_items m ON m.item_id = c.item_id;

  -- Step 8: restaurant minimum order.
  IF v_subtotal < v_min_order THEN
    SET v_msg = CONCAT('Subtotal Rs ', FORMAT(v_subtotal, 0), ' is below the restaurant minimum of Rs ', FORMAT(v_min_order, 0));
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- Step 9: optional promo code. check_promo applies every promo rule (and
  -- SIGNALs the reason if one fails). It locks the promo row FOR UPDATE; we are
  -- inside our transaction, so the lock is held until COMMIT/ROLLBACK and two
  -- customers cannot both take the last allowed use.
  IF p_promo_code IS NOT NULL AND p_promo_code <> '' THEN
    CALL check_promo(p_promo_code, p_restaurant_id, v_subtotal, v_promo_id, v_discount);
    -- consume one use (row still locked by check_promo).
    UPDATE promotions SET times_used = times_used + 1 WHERE promo_id = v_promo_id;
  END IF;

  -- Step 10: delivery distance, fee and ETA (same formulas as the generator).
  SET v_km    = fn_distance_km(v_r_lat, v_r_lng, v_a_lat, v_a_lng);
  SET v_fee   = ROUND(50 + 15 * v_km);                         -- Rs 50 + Rs 15 per km, whole rupees
  SET v_total = v_subtotal - v_discount + v_fee;

  -- Step 11: write the order. The AFTER INSERT trigger adds the first history row.
  INSERT INTO orders (customer_id, restaurant_id, address_id, status,
                      subtotal, discount, delivery_fee, total,
                      distance_km, estimated_minutes, placed_at)
  VALUES (p_customer_id, p_restaurant_id, p_address_id, 'placed',
          v_subtotal, v_discount, v_fee, v_total,
          v_km, ROUND(18 + 2.6 * v_km), v_now);
  SET p_order_id = LAST_INSERT_ID();   -- read it now: the next INSERT would change it

  -- Step 11b: record the promo use (promo_redemption.order_id is UNIQUE, so an
  -- order can never redeem twice). Same transaction: no order without its
  -- redemption, and no redemption without its order.
  IF v_promo_id IS NOT NULL THEN
    INSERT INTO promo_redemption (promo_id, order_id, redeemed_at)
    VALUES (v_promo_id, p_order_id, v_now);
  END IF;

  -- Step 12: line items with a price snapshot.
  INSERT INTO order_items (order_id, item_id, quantity, unit_price)
  SELECT p_order_id, c.item_id, c.quantity, m.price
    FROM tmp_cart c JOIN menu_items m ON m.item_id = c.item_id;

  -- Step 13: payment. Card/wallet are charged now; cash is collected on delivery.
  INSERT INTO payments (order_id, method, amount, status, paid_at)
  VALUES (p_order_id, p_payment_method, v_total,
          IF(p_payment_method = 'cash', 'pending', 'paid'),
          IF(p_payment_method = 'cash', NULL, v_now));

  -- Step 14: make it permanent and tidy up.
  COMMIT;
  DROP TEMPORARY TABLE IF EXISTS tmp_cart;
END $$

-- -----------------------------------------------------------------------------
-- assign_rider: give an order the nearest available rider, safely under
-- concurrency.
--
--   CALL assign_rider(order_id, @rider_id);
--
-- Locking plan:
--   1. lock the ORDER row (FOR UPDATE OF o). Two calls for the same order run
--      one after the other, and the second sees rider_id already set.
--   2. read candidate riders WITHOUT locks, nearest first (cursor).
--   3. lock ONE candidate at a time by primary key with SKIP LOCKED. A rider
--      another session is assigning right now is skipped, not waited for.
--      A single-row PK lookup locks exactly that row. A "WHERE status='available'
--      ORDER BY distance ... FOR UPDATE" would lock every row it scanned
--      (= all free riders), and a parallel call would find none.
--
-- Test hook: SET @assign_rider_sleep = 15 in a session to hold the locks for
-- 15 seconds before COMMIT (used by the two-terminal concurrency test).
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS assign_rider $$
CREATE PROCEDURE assign_rider(IN p_order_id INT UNSIGNED, OUT p_rider_id INT UNSIGNED)
BEGIN
  DECLARE v_msg        VARCHAR(128);
  DECLARE v_status     VARCHAR(20);
  DECLARE v_has_rider  INT UNSIGNED;
  DECLARE v_r_lat      DECIMAL(9,6);
  DECLARE v_r_lng      DECIMAL(9,6);
  DECLARE v_candidate  INT UNSIGNED;
  DECLARE v_pick       INT UNSIGNED DEFAULT NULL;
  DECLARE v_no_row     BOOLEAN DEFAULT FALSE;

  -- Candidate list, nearest to the restaurant first. Plain (non-locking) read.
  DECLARE cur_riders CURSOR FOR
    SELECT rider_id FROM riders
     WHERE status = 'available'
     ORDER BY fn_distance_km(lat, lng, v_r_lat, v_r_lng), rider_id;

  -- FETCH past the end, or a SELECT INTO that finds nothing, sets this flag.
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_no_row = TRUE;

  -- Any real error: undo and re-raise.
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  SET p_rider_id = NULL;
  START TRANSACTION;

  -- Step 1: lock the order row only (OF o), not the restaurant row, so orders
  -- from the same restaurant can be assigned in parallel.
  SELECT o.status, o.rider_id, r.lat, r.lng
    INTO v_status, v_has_rider, v_r_lat, v_r_lng
    FROM orders o JOIN restaurants r ON r.restaurant_id = o.restaurant_id
   WHERE o.order_id = p_order_id
     FOR UPDATE OF o;
  IF v_status IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Order not found';
  END IF;
  IF v_has_rider IS NOT NULL THEN
    SET v_msg = CONCAT('Order ', p_order_id, ' already has rider ', v_has_rider);
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;
  IF v_status NOT IN ('accepted', 'preparing', 'ready') THEN
    SET v_msg = CONCAT('Order must be accepted, preparing or ready to assign a rider (it is ', v_status, ')');
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
  END IF;

  -- Step 2: walk candidates nearest-first; lock the first one we can get.
  OPEN cur_riders;
  pick_loop: LOOP
    SET v_no_row = FALSE;
    FETCH cur_riders INTO v_candidate;
    IF v_no_row THEN
      LEAVE pick_loop;                       -- ran out of candidates
    END IF;
    -- PK lookup + re-check status on the latest committed row (a locking read
    -- always reads the newest version). SKIP LOCKED: someone else has it, move on.
    SELECT rider_id INTO v_pick
      FROM riders
     WHERE rider_id = v_candidate AND status = 'available'
       FOR UPDATE SKIP LOCKED;
    IF v_pick IS NOT NULL THEN
      LEAVE pick_loop;                       -- got one, and it is locked by us
    END IF;
  END LOOP;
  CLOSE cur_riders;

  IF v_pick IS NULL THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'No rider available right now';
  END IF;

  -- Optional pause so a second terminal can collide with us (test only).
  IF @assign_rider_sleep IS NOT NULL AND @assign_rider_sleep > 0 THEN
    DO SLEEP(@assign_rider_sleep);
  END IF;

  -- Step 3: both rows are locked by us. Apply the assignment.
  UPDATE riders SET status = 'busy'     WHERE rider_id = v_pick;
  UPDATE orders SET rider_id = v_pick   WHERE order_id = p_order_id;
  COMMIT;
  SET p_rider_id = v_pick;
END $$

-- -----------------------------------------------------------------------------
-- refresh_restaurant_rating: recompute the cached rating for one restaurant
-- from the reviews (exact AVG, so rounding errors never pile up).
-- Called by the review triggers.
-- -----------------------------------------------------------------------------
DROP PROCEDURE IF EXISTS refresh_restaurant_rating $$
CREATE PROCEDURE refresh_restaurant_rating(IN p_restaurant_id INT UNSIGNED)
BEGIN
  UPDATE restaurants r
     SET r.rating_avg   = (SELECT ROUND(AVG(v.rating), 2)
                             FROM reviews v JOIN orders o ON o.order_id = v.order_id
                            WHERE o.restaurant_id = p_restaurant_id),
         r.rating_count = (SELECT COUNT(*)
                             FROM reviews v JOIN orders o ON o.order_id = v.order_id
                            WHERE o.restaurant_id = p_restaurant_id)
   WHERE r.restaurant_id = p_restaurant_id;
END $$

DELIMITER ;
