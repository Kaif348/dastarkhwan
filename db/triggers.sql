-- =============================================================================
-- Food Delivery - triggers
-- Load AFTER procedures.sql (the review triggers call refresh_restaurant_rating).
--
-- Bulk-load bypass: every trigger first checks the SESSION variable
-- @loading_history. generate_data.py sets it to 1 so it can insert six months
-- of history with its own timestamps. Every other session leaves it NULL, so
-- the rules always apply there.
--
-- Order lifecycle enforced here:
--   placed -> confirmed -> preparing -> ready -> picked_up -> delivered
--   placed | confirmed | preparing   -> cancelled
--   delivered / cancelled are final.
-- =============================================================================
USE food_delivery;

DELIMITER $$

-- -----------------------------------------------------------------------------
-- trg_orders_ai: AFTER INSERT on orders
-- Write the first history row (NULL -> placed) for every new order.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_orders_ai $$
CREATE TRIGGER trg_orders_ai
AFTER INSERT ON orders
FOR EACH ROW
BEGIN
  IF COALESCE(@loading_history, 0) <> 1 THEN
    INSERT INTO order_status_history (order_id, old_status, new_status, changed_at)
    VALUES (NEW.order_id, NULL, NEW.status, NEW.placed_at);
  END IF;
END $$

-- -----------------------------------------------------------------------------
-- trg_orders_bu: BEFORE UPDATE on orders
-- Runs before the row is written, so it can (a) reject the change with SIGNAL
-- and (b) fill in columns by assigning to NEW.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_orders_bu $$
CREATE TRIGGER trg_orders_bu
BEFORE UPDATE ON orders
FOR EACH ROW
BEGIN
  DECLARE v_msg VARCHAR(128);

  -- Only act on real status changes. Updates such as assigning a rider leave
  -- the status as is and pass straight through.
  IF COALESCE(@loading_history, 0) <> 1 AND NEW.status <> OLD.status THEN

    -- Step 1: allow only the arrows of the state machine.
    IF NOT (   (OLD.status = 'placed'    AND NEW.status IN ('confirmed', 'cancelled'))
            OR (OLD.status = 'confirmed' AND NEW.status IN ('preparing', 'cancelled'))
            OR (OLD.status = 'preparing' AND NEW.status IN ('ready', 'cancelled'))
            OR (OLD.status = 'ready'     AND NEW.status = 'picked_up')
            OR (OLD.status = 'picked_up' AND NEW.status = 'delivered')) THEN
      SET v_msg = CONCAT('Illegal status change: ', OLD.status, ' -> ', NEW.status);
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = v_msg;
    END IF;

    -- Step 2: nobody can pick up an order that has no rider.
    IF NEW.status = 'picked_up' AND NEW.rider_id IS NULL THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Cannot mark picked_up: no rider assigned';
    END IF;

    -- Step 3: delivered -> stamp the time and compute how long it really took.
    IF NEW.status = 'delivered' THEN
      SET NEW.delivered_at   = COALESCE(NEW.delivered_at, NOW());
      SET NEW.actual_minutes = TIMESTAMPDIFF(MINUTE, NEW.placed_at, NEW.delivered_at);
    END IF;

    -- Step 4: cancelled -> stamp the time.
    IF NEW.status = 'cancelled' THEN
      SET NEW.cancelled_at = COALESCE(NEW.cancelled_at, NOW());
    END IF;
  END IF;
END $$

-- -----------------------------------------------------------------------------
-- trg_orders_au: AFTER UPDATE on orders
-- The row is now written. Record the change and update the related tables.
-- (Writing to OTHER tables is allowed; a trigger may not modify its own table.)
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_orders_au $$
CREATE TRIGGER trg_orders_au
AFTER UPDATE ON orders
FOR EACH ROW
BEGIN
  IF COALESCE(@loading_history, 0) <> 1 AND NEW.status <> OLD.status THEN

    -- Step 1: audit trail. Use the stamped time for final states so the
    -- history matches delivered_at / cancelled_at exactly.
    INSERT INTO order_status_history (order_id, old_status, new_status, changed_at)
    VALUES (NEW.order_id, OLD.status, NEW.status,
            CASE NEW.status WHEN 'delivered' THEN NEW.delivered_at
                            WHEN 'cancelled' THEN NEW.cancelled_at
                            ELSE NOW() END);

    -- Step 2: the order is finished -> free its rider for the next job.
    IF NEW.status IN ('delivered', 'cancelled') AND NEW.rider_id IS NOT NULL THEN
      UPDATE riders SET status = 'available'
       WHERE rider_id = NEW.rider_id AND status = 'busy';
    END IF;

    -- Step 3: settle the payment.
    --   delivered: cash collected at the door -> paid
    --   cancelled: prepaid -> refunded, cash never collected -> void
    IF NEW.status = 'delivered' THEN
      UPDATE payments SET status = 'paid', paid_at = NEW.delivered_at
       WHERE order_id = NEW.order_id AND status = 'pending';
    ELSEIF NEW.status = 'cancelled' THEN
      UPDATE payments SET status = IF(status = 'paid', 'refunded', 'void')
       WHERE order_id = NEW.order_id AND status IN ('paid', 'pending');
    END IF;
  END IF;
END $$

-- -----------------------------------------------------------------------------
-- trg_reviews_bi: BEFORE INSERT on reviews
-- You can only review food you actually received.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_reviews_bi $$
CREATE TRIGGER trg_reviews_bi
BEFORE INSERT ON reviews
FOR EACH ROW
BEGIN
  IF COALESCE(@loading_history, 0) <> 1 THEN
    IF (SELECT status FROM orders WHERE order_id = NEW.order_id) <> 'delivered' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Only delivered orders can be reviewed';
    END IF;
  END IF;
END $$

-- -----------------------------------------------------------------------------
-- trg_reviews_ai / _au / _ad: keep restaurants.rating_avg and rating_count in
-- step with the reviews (insert, edit and delete all change the average).
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_reviews_ai $$
CREATE TRIGGER trg_reviews_ai
AFTER INSERT ON reviews
FOR EACH ROW
BEGIN
  IF COALESCE(@loading_history, 0) <> 1 THEN
    CALL refresh_restaurant_rating((SELECT restaurant_id FROM orders WHERE order_id = NEW.order_id));
  END IF;
END $$

DROP TRIGGER IF EXISTS trg_reviews_au $$
CREATE TRIGGER trg_reviews_au
AFTER UPDATE ON reviews
FOR EACH ROW
BEGIN
  IF COALESCE(@loading_history, 0) <> 1 AND NEW.rating <> OLD.rating THEN
    CALL refresh_restaurant_rating((SELECT restaurant_id FROM orders WHERE order_id = NEW.order_id));
  END IF;
END $$

DROP TRIGGER IF EXISTS trg_reviews_ad $$
CREATE TRIGGER trg_reviews_ad
AFTER DELETE ON reviews
FOR EACH ROW
BEGIN
  IF COALESCE(@loading_history, 0) <> 1 THEN
    CALL refresh_restaurant_rating((SELECT restaurant_id FROM orders WHERE order_id = OLD.order_id));
  END IF;
END $$

DELIMITER ;
