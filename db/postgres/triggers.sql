-- =============================================================================
-- Dastarkhwan - triggers
-- Run after functions.sql. In PostgreSQL a trigger has two parts: a trigger FUNCTION
-- (the code, RETURNS trigger) and the TRIGGER that attaches it to a table and event.
--
-- Bulk-load bypass: every trigger first checks the setting app.loading_history.
-- generate_data.py sets it to 1 with SET LOCAL (only for its own transaction), so it can
-- insert six months of history with its own timestamps. Everywhere else it is unset,
-- so the rules always apply. (MySQL version: the session variable @loading_history.)
--
-- Order lifecycle enforced here:
--   placed -> accepted -> preparing -> ready -> picked_up -> delivered
--   placed | accepted | preparing   -> cancelled
--   delivered / cancelled are final.
--
-- SECURITY DEFINER: a trigger writes to tables the current role may not touch (an owner
-- may change orders.status but has no rights on payments), as in MySQL.
-- =============================================================================

CREATE FUNCTION fn_loading_history() RETURNS BOOLEAN
LANGUAGE sql STABLE
AS $$ SELECT COALESCE(current_setting('app.loading_history', true), '') = '1' $$;

-- -----------------------------------------------------------------------------
-- trg_orders_ai: AFTER INSERT on orders
-- Write the first history row (NULL -> placed) for every new order.
-- -----------------------------------------------------------------------------
CREATE FUNCTION trgfn_orders_ai() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT fn_loading_history() THEN
    INSERT INTO order_status_history (order_id, old_status, new_status, changed_at)
    VALUES (NEW.order_id, NULL, NEW.status, NEW.placed_at);
  END IF;
  RETURN NULL;                       -- ignored for AFTER triggers
END $$;

CREATE TRIGGER trg_orders_ai AFTER INSERT ON orders
FOR EACH ROW EXECUTE FUNCTION trgfn_orders_ai();

-- -----------------------------------------------------------------------------
-- trg_orders_bu: BEFORE UPDATE on orders
-- Runs before the row is written, so it can (a) reject the change with an exception
-- and (b) fill in columns by assigning to NEW.
-- WHEN: only real status changes. Updates such as assigning a rider leave the status
-- as it is and never start the function.
-- -----------------------------------------------------------------------------
CREATE FUNCTION trgfn_orders_bu() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF fn_loading_history() THEN
    RETURN NEW;
  END IF;

  -- Step 1: allow only the arrows of the state machine.
  IF NOT (   (OLD.status = 'placed'    AND NEW.status IN ('accepted', 'cancelled'))
          OR (OLD.status = 'accepted'  AND NEW.status IN ('preparing', 'cancelled'))
          OR (OLD.status = 'preparing' AND NEW.status IN ('ready', 'cancelled'))
          OR (OLD.status = 'ready'     AND NEW.status = 'picked_up')
          OR (OLD.status = 'picked_up' AND NEW.status = 'delivered')) THEN
    RAISE EXCEPTION 'Illegal status change: % -> %', OLD.status, NEW.status;
  END IF;

  -- Step 2: nobody can pick up an order that has no rider.
  IF NEW.status = 'picked_up' AND NEW.rider_id IS NULL THEN
    RAISE EXCEPTION 'Cannot mark picked_up: no rider assigned';
  END IF;

  -- Step 3: delivered -> stamp the time and compute how long it really took
  -- (whole minutes, rounded down).
  IF NEW.status = 'delivered' THEN
    NEW.delivered_at   := COALESCE(NEW.delivered_at, date_trunc('second', now()));
    NEW.actual_minutes := TRUNC(EXTRACT(EPOCH FROM NEW.delivered_at - NEW.placed_at) / 60);
  END IF;

  -- Step 4: cancelled -> stamp the time.
  IF NEW.status = 'cancelled' THEN
    NEW.cancelled_at := COALESCE(NEW.cancelled_at, date_trunc('second', now()));
  END IF;
  RETURN NEW;                        -- the row as it will be written
END $$;

CREATE TRIGGER trg_orders_bu BEFORE UPDATE ON orders
FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
EXECUTE FUNCTION trgfn_orders_bu();

-- -----------------------------------------------------------------------------
-- trg_orders_au: AFTER UPDATE on orders
-- The row is now written. Record the change and update the related tables.
-- -----------------------------------------------------------------------------
CREATE FUNCTION trgfn_orders_au() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF fn_loading_history() THEN
    RETURN NULL;
  END IF;

  -- Step 1: audit trail. Use the stamped time for final states so the
  -- history matches delivered_at / cancelled_at exactly.
  INSERT INTO order_status_history (order_id, old_status, new_status, changed_at)
  VALUES (NEW.order_id, OLD.status, NEW.status,
          CASE NEW.status WHEN 'delivered' THEN NEW.delivered_at
                          WHEN 'cancelled' THEN NEW.cancelled_at
                          ELSE date_trunc('second', now()) END);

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
  ELSIF NEW.status = 'cancelled' THEN
    UPDATE payments SET status = CASE WHEN status = 'paid' THEN 'refunded' ELSE 'void' END::payment_status
     WHERE order_id = NEW.order_id AND status IN ('paid', 'pending');
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER trg_orders_au AFTER UPDATE ON orders
FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status)
EXECUTE FUNCTION trgfn_orders_au();

-- -----------------------------------------------------------------------------
-- trg_reviews_bi: BEFORE INSERT on reviews
-- You can only review food you actually received.
-- -----------------------------------------------------------------------------
CREATE FUNCTION trgfn_reviews_bi() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT fn_loading_history()
     AND (SELECT status FROM orders WHERE order_id = NEW.order_id) <> 'delivered' THEN
    RAISE EXCEPTION 'Only delivered orders can be reviewed';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER trg_reviews_bi BEFORE INSERT ON reviews
FOR EACH ROW EXECUTE FUNCTION trgfn_reviews_bi();

-- -----------------------------------------------------------------------------
-- trg_reviews_ai / _au / _ad: keep restaurants.rating_avg and rating_count in
-- step with the reviews (insert, edit and delete all change the average).
-- One function serves all three. TG_OP says which event it is; a DELETE has no NEW row.
-- -----------------------------------------------------------------------------
CREATE FUNCTION trgfn_reviews_rating() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_order_id INTEGER;
BEGIN
  IF NOT fn_loading_history() THEN
    IF TG_OP = 'DELETE' THEN
      v_order_id := OLD.order_id;
    ELSE
      v_order_id := NEW.order_id;
    END IF;
    PERFORM refresh_restaurant_rating((SELECT restaurant_id FROM orders WHERE order_id = v_order_id));
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER trg_reviews_ai AFTER INSERT ON reviews
FOR EACH ROW EXECUTE FUNCTION trgfn_reviews_rating();

CREATE TRIGGER trg_reviews_au AFTER UPDATE ON reviews
FOR EACH ROW WHEN (NEW.rating IS DISTINCT FROM OLD.rating)
EXECUTE FUNCTION trgfn_reviews_rating();

CREATE TRIGGER trg_reviews_ad AFTER DELETE ON reviews
FOR EACH ROW EXECUTE FUNCTION trgfn_reviews_rating();
