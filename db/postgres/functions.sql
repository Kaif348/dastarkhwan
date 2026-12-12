-- =============================================================================
-- Dastarkhwan - functions (PL/pgSQL)
-- Run after schema.sql. Same logic, same order of checks and same error messages as
-- the MySQL procedures (db/mysql/procedures.sql).
--
-- Errors: RAISE EXCEPTION without an error code has SQLSTATE P0001 ("raise_exception").
-- The API turns P0001 into HTTP 400 with the message (MySQL version: SIGNAL '45000').
--
-- Transactions: the MySQL procedures ran START TRANSACTION / COMMIT / ROLLBACK
-- themselves. A PostgreSQL function always runs INSIDE the caller's transaction. One
-- `SELECT place_order(...)` is one statement and so one transaction: an exception undoes
-- everything the function did, and success is committed as a whole.
--
-- SECURITY DEFINER: the function runs with the rights of its owner (what MySQL does by
-- default), so a role with only EXECUTE can order through the checks but cannot write to
-- the tables. search_path is fixed so the caller cannot slip in other tables.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- fn_distance_km: great-circle (haversine) distance between two lat/lng points in km.
-- Same formula as data/generate_data.py, so new orders match the history.
-- -----------------------------------------------------------------------------
CREATE FUNCTION fn_distance_km(lat1 NUMERIC, lng1 NUMERIC, lat2 NUMERIC, lng2 NUMERIC)
RETURNS NUMERIC
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT ROUND((2 * 6371 * ASIN(SQRT(
           POWER(SIN(RADIANS((lat2 - lat1)::float8) / 2), 2) +
           COS(RADIANS(lat1::float8)) * COS(RADIANS(lat2::float8))
             * POWER(SIN(RADIANS((lng2 - lng1)::float8) / 2), 2))))::numeric, 2)
$$;

-- -----------------------------------------------------------------------------
-- fn_is_open: is a restaurant with these hours open at time t?
--   opens = closes -> open 24 hours
--   opens < closes -> same-day window   [opens, closes)
--   opens > closes -> crosses midnight  [opens, 24:00) or [00:00, closes)
-- -----------------------------------------------------------------------------
CREATE FUNCTION fn_is_open(p_opens TIME, p_closes TIME, p_t TIME)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$
  SELECT CASE
           WHEN p_opens = p_closes THEN TRUE
           WHEN p_opens < p_closes THEN p_t >= p_opens AND p_t < p_closes
           ELSE p_t >= p_opens OR p_t < p_closes
         END
$$;

-- -----------------------------------------------------------------------------
-- check_promo: apply every promo-code rule for a cart subtotal at a restaurant.
-- Returns the promo id and the discount, or raises a readable reason.
--
--   SELECT * FROM check_promo('WELCOME10', 22, 2000);     -- promo_id | discount
--
-- Used by place_order (inside its transaction) and by the API endpoint
-- POST /api/promos/validate (on its own), so the rules exist in ONE place.
-- It does NOT consume a use; place_order does that.
-- -----------------------------------------------------------------------------
CREATE FUNCTION check_promo(
  p_code           VARCHAR,
  p_restaurant_id  INTEGER,
  p_subtotal       NUMERIC,
  OUT promo_id     INTEGER,
  OUT discount     NUMERIC)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v promotions%ROWTYPE;
BEGIN
  -- 1. read the promo row and lock it (FOR UPDATE). The lock lasts until the
  --    transaction ends: inside place_order that is the whole order.
  SELECT * INTO v FROM promotions p WHERE p.code = p_code FOR UPDATE;

  -- 2. each rule gives its own message so the user knows what went wrong.
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Promo code not found';
  END IF;
  IF NOT v.is_active THEN
    RAISE EXCEPTION 'Promo code is not active';
  END IF;
  IF now() < v.valid_from THEN
    RAISE EXCEPTION 'Promo code is not valid yet';
  END IF;
  IF now() >= v.valid_to THEN
    RAISE EXCEPTION 'Promo code has expired';
  END IF;
  IF v.restaurant_id IS NOT NULL AND v.restaurant_id <> p_restaurant_id THEN
    RAISE EXCEPTION 'Promo code is not valid at this restaurant';
  END IF;
  IF v.usage_limit IS NOT NULL AND v.times_used >= v.usage_limit THEN
    RAISE EXCEPTION 'Promo code usage limit reached';
  END IF;
  IF p_subtotal < v.min_order THEN
    RAISE EXCEPTION 'Subtotal Rs % is below the promo minimum of Rs %',
      to_char(p_subtotal, 'FM999,999,999,990'), to_char(v.min_order, 'FM999,999,999,990');
  END IF;

  -- 3. discount: percent is capped by max_discount; flat never exceeds the subtotal.
  IF v.discount_type = 'percent' THEN
    discount := ROUND(p_subtotal * v.discount_value / 100);        -- whole rupees
    IF v.max_discount IS NOT NULL THEN
      discount := LEAST(discount, v.max_discount);
    END IF;
  ELSE
    discount := LEAST(v.discount_value, p_subtotal);
  END IF;
  promo_id := v.promo_id;
END $$;

-- -----------------------------------------------------------------------------
-- place_order: validate and create an order atomically. Returns the new order_id.
--
--   SELECT place_order(customer_id, restaurant_id, address_id,
--                      '[{"item_id": 12, "qty": 2}, {"item_id": 15}]',   -- qty defaults to 1
--                      'WELCOME10' or NULL, 'card'|'cash'|'wallet');
--
-- Either everything is written (order + items + payment + promo usage + history row via
-- trigger) or nothing is: any exception rolls the whole statement back.
-- -----------------------------------------------------------------------------
CREATE FUNCTION place_order(
  p_customer_id    INTEGER,
  p_restaurant_id  INTEGER,
  p_address_id     INTEGER,
  p_items          JSONB,
  p_promo_code     VARCHAR,
  p_payment_method VARCHAR)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_now       TIMESTAMPTZ := date_trunc('second', now());   -- one clock reading for the whole order
  v_rest      restaurants%ROWTYPE;
  v_a_lat     NUMERIC;
  v_a_lng     NUMERIC;
  v_ids       INTEGER[];        -- the cart: item ids and, at the same positions, quantities
  v_qtys      INTEGER[];
  v_bad_item  INTEGER;
  v_subtotal  NUMERIC;
  v_discount  NUMERIC := 0;
  v_promo_id  INTEGER;
  v_km        NUMERIC;
  v_fee       NUMERIC;
  v_total     NUMERIC;
  v_order_id  INTEGER;
BEGIN
  -- Step 1: cheap argument checks before touching any table.
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Order must contain at least one item';
  END IF;
  IF p_payment_method IS NULL OR p_payment_method NOT IN ('card', 'cash', 'wallet') THEN
    RAISE EXCEPTION 'Payment method must be card, cash or wallet';
  END IF;

  -- Step 1b: the buyer must be a CUSTOMER. orders.customer_id references users,
  -- and an FK cannot check the role, so this function does it (DECISIONS D30).
  IF NOT EXISTS (SELECT 1 FROM users WHERE user_id = p_customer_id AND role = 'customer') THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  -- Step 2: the restaurant must exist, be active, and be open right now (Pakistan time).
  SELECT * INTO v_rest FROM restaurants WHERE restaurant_id = p_restaurant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Restaurant not found';
  END IF;
  IF NOT v_rest.is_active THEN
    RAISE EXCEPTION 'Restaurant is not accepting orders';
  END IF;
  IF NOT fn_is_open(v_rest.opens_at, v_rest.closes_at, (v_now AT TIME ZONE 'Asia/Karachi')::time) THEN
    RAISE EXCEPTION 'Restaurant is closed (hours %-%)',
      to_char(v_rest.opens_at, 'HH24:MI'), to_char(v_rest.closes_at, 'HH24:MI');
  END IF;

  -- Step 3: the address must belong to this customer.
  SELECT lat, lng INTO v_a_lat, v_a_lng
    FROM addresses WHERE address_id = p_address_id AND customer_id = p_customer_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Address not found for this customer';
  END IF;

  -- Step 4: unpack the JSON cart. jsonb_to_recordset turns the array into rows;
  -- duplicate item_ids are merged by GROUP BY. The result is kept in two arrays, read
  -- back below with unnest() (no temporary table, so nothing to clean up in a pool).
  IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS j(item_id INTEGER) WHERE j.item_id IS NULL) THEN
    RAISE EXCEPTION 'Every item needs an item_id';
  END IF;
  SELECT array_agg(c.item_id ORDER BY c.item_id), array_agg(c.quantity ORDER BY c.item_id)
    INTO v_ids, v_qtys
    FROM (SELECT j.item_id, SUM(COALESCE(j.qty, 1)) AS quantity
            FROM jsonb_to_recordset(p_items) AS j(item_id INTEGER, qty INTEGER)
           GROUP BY j.item_id) c;

  IF EXISTS (SELECT 1 FROM unnest(v_qtys) AS q WHERE q < 1 OR q > 50) THEN
    RAISE EXCEPTION 'Each item quantity must be between 1 and 50';
  END IF;

  -- Step 5: every item must exist AND belong to this restaurant.
  -- LEFT JOIN with the restaurant in the ON clause: a missing match = foreign item.
  SELECT MIN(c.item_id) INTO v_bad_item
    FROM unnest(v_ids) AS c(item_id)
    LEFT JOIN menu_items m ON m.item_id = c.item_id AND m.restaurant_id = p_restaurant_id
   WHERE m.item_id IS NULL;
  IF v_bad_item IS NOT NULL THEN
    RAISE EXCEPTION 'Item % does not belong to this restaurant', v_bad_item;
  END IF;

  -- Step 6: every item must currently be available.
  SELECT MIN(m.item_id) INTO v_bad_item
    FROM menu_items m WHERE m.item_id = ANY (v_ids) AND NOT m.is_available;
  IF v_bad_item IS NOT NULL THEN
    RAISE EXCEPTION 'Item % is not available right now', v_bad_item;
  END IF;

  -- Step 7: price the cart from the CURRENT menu (never trust prices from the client).
  SELECT SUM(c.quantity * m.price) INTO v_subtotal
    FROM unnest(v_ids, v_qtys) AS c(item_id, quantity)
    JOIN menu_items m ON m.item_id = c.item_id;

  -- Step 8: restaurant minimum order.
  IF v_subtotal < v_rest.min_order THEN
    RAISE EXCEPTION 'Subtotal Rs % is below the restaurant minimum of Rs %',
      to_char(v_subtotal, 'FM999,999,999,990'), to_char(v_rest.min_order, 'FM999,999,999,990');
  END IF;

  -- Step 9: optional promo code. check_promo applies every promo rule (and raises the
  -- reason if one fails). It locks the promo row FOR UPDATE; we are in the same
  -- transaction, so the lock is held until COMMIT/ROLLBACK and two customers cannot
  -- both take the last allowed use.
  IF p_promo_code IS NOT NULL AND p_promo_code <> '' THEN
    SELECT c.promo_id, c.discount INTO v_promo_id, v_discount
      FROM check_promo(p_promo_code, p_restaurant_id, v_subtotal) c;
    UPDATE promotions SET times_used = times_used + 1 WHERE promo_id = v_promo_id;   -- consume one use
  END IF;

  -- Step 10: delivery distance, fee and ETA (same formulas as the generator).
  v_km    := fn_distance_km(v_rest.lat, v_rest.lng, v_a_lat, v_a_lng);
  v_fee   := ROUND(50 + 15 * v_km);                            -- Rs 50 + Rs 15 per km, whole rupees
  v_total := v_subtotal - v_discount + v_fee;

  -- Step 11: write the order. The AFTER INSERT trigger adds the first history row.
  INSERT INTO orders (customer_id, restaurant_id, address_id, status,
                      subtotal, discount, delivery_fee, total,
                      distance_km, estimated_minutes, placed_at)
  VALUES (p_customer_id, p_restaurant_id, p_address_id, 'placed',
          v_subtotal, v_discount, v_fee, v_total,
          v_km, ROUND(18 + 2.6 * v_km), v_now)
  RETURNING order_id INTO v_order_id;

  -- Step 11b: record the promo use (promo_redemption.order_id is UNIQUE, so an
  -- order can never redeem twice). Same transaction: no order without its
  -- redemption, and no redemption without its order.
  IF v_promo_id IS NOT NULL THEN
    INSERT INTO promo_redemption (promo_id, order_id, redeemed_at)
    VALUES (v_promo_id, v_order_id, v_now);
  END IF;

  -- Step 12: line items with a price snapshot.
  INSERT INTO order_items (order_id, item_id, quantity, unit_price)
  SELECT v_order_id, c.item_id, c.quantity, m.price
    FROM unnest(v_ids, v_qtys) AS c(item_id, quantity)
    JOIN menu_items m ON m.item_id = c.item_id;

  -- Step 13: payment. Card/wallet are charged now; cash is collected on delivery.
  INSERT INTO payments (order_id, method, amount, status, paid_at)
  VALUES (v_order_id, p_payment_method::payment_method, v_total,
          CASE WHEN p_payment_method = 'cash' THEN 'pending' ELSE 'paid' END::payment_status,
          CASE WHEN p_payment_method = 'cash' THEN NULL ELSE v_now END);

  RETURN v_order_id;
END $$;

-- -----------------------------------------------------------------------------
-- assign_rider: give an order the nearest available rider, safely under concurrency.
-- Returns the rider_id.
--
--   SELECT assign_rider(order_id);
--
-- Locking plan:
--   1. lock the ORDER row (FOR UPDATE OF o). Two calls for the same order run one after
--      the other, and the second sees rider_id already set.
--   2. take the nearest free rider with ORDER BY distance LIMIT 1 FOR UPDATE SKIP LOCKED.
--      A rider another session is assigning right now is skipped, not waited for.
--      PostgreSQL locks rows as they leave the sort, so only the ONE returned row is
--      locked. (InnoDB locks every row it scans, so the MySQL version needed a cursor
--      and a primary-key lookup per candidate to get the same effect.)
--
-- Test hook: SET app.assign_rider_sleep = '15' in a session to hold the locks for
-- 15 seconds before the update (used by the two-session concurrency test).
-- -----------------------------------------------------------------------------
CREATE FUNCTION assign_rider(p_order_id INTEGER)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_status     order_status;
  v_has_rider  INTEGER;
  v_r_lat      NUMERIC;
  v_r_lng      NUMERIC;
  v_pick       INTEGER;
  v_sleep      NUMERIC := COALESCE(NULLIF(current_setting('app.assign_rider_sleep', true), ''), '0')::numeric;
BEGIN
  -- Step 1: lock the order row only (OF o), not the restaurant row, so orders
  -- from the same restaurant can be assigned in parallel.
  SELECT o.status, o.rider_id, r.lat, r.lng
    INTO v_status, v_has_rider, v_r_lat, v_r_lng
    FROM orders o JOIN restaurants r ON r.restaurant_id = o.restaurant_id
   WHERE o.order_id = p_order_id
     FOR UPDATE OF o;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found';
  END IF;
  IF v_has_rider IS NOT NULL THEN
    RAISE EXCEPTION 'Order % already has rider %', p_order_id, v_has_rider;
  END IF;
  IF v_status NOT IN ('accepted', 'preparing', 'ready') THEN
    RAISE EXCEPTION 'Order must be accepted, preparing or ready to assign a rider (it is %)', v_status;
  END IF;

  -- Step 2: nearest free rider that nobody else has locked.
  SELECT rider_id INTO v_pick
    FROM riders
   WHERE status = 'available'
   ORDER BY fn_distance_km(lat, lng, v_r_lat, v_r_lng), rider_id
   LIMIT 1
     FOR UPDATE SKIP LOCKED;
  IF v_pick IS NULL THEN
    RAISE EXCEPTION 'No rider available right now';
  END IF;

  -- Optional pause so a second session can collide with us (test only).
  IF v_sleep > 0 THEN
    PERFORM pg_sleep(v_sleep);
  END IF;

  -- Step 3: both rows are locked by us. Apply the assignment.
  UPDATE riders SET status = 'busy'   WHERE rider_id = v_pick;
  UPDATE orders SET rider_id = v_pick WHERE order_id = p_order_id;
  RETURN v_pick;
END $$;

-- -----------------------------------------------------------------------------
-- refresh_restaurant_rating: recompute the cached rating for one restaurant
-- from the reviews (exact AVG, so rounding errors never pile up).
-- Called by the review triggers.
-- -----------------------------------------------------------------------------
CREATE FUNCTION refresh_restaurant_rating(p_restaurant_id INTEGER)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  UPDATE restaurants r
     SET rating_avg = x.avg_rating, rating_count = x.n
    FROM (SELECT ROUND(AVG(v.rating), 2) AS avg_rating, COUNT(*) AS n
            FROM reviews v JOIN orders o ON o.order_id = v.order_id
           WHERE o.restaurant_id = p_restaurant_id) x
   WHERE r.restaurant_id = p_restaurant_id
$$;
