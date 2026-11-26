-- =============================================================================
-- Food Delivery - performance indexes
-- NOT applied by schema.sql. Workflow for docs/performance.md:
--   1. time the benchmark queries on the bare schema (PK/UNIQUE/FK indexes only)
--   2. apply this file
--   3. re-time and compare EXPLAIN ANALYZE output
-- Run drop_indexes section at the bottom to go back to "before".
-- =============================================================================
USE food_delivery;

-- Q: a restaurant's orders over a date range (dashboard, revenue per day).
-- Leftmost column = equality filter, second = range -> one index range scan.
-- Also serves the FK on restaurant_id, so InnoDB drops its auto FK index.
CREATE INDEX idx_orders_restaurant_placed ON orders (restaurant_id, placed_at);

-- Q: a customer's order history, newest first ("My orders").
CREATE INDEX idx_orders_customer_placed ON orders (customer_id, placed_at);

-- Q: platform-wide reports filtered only by time (orders per hour/day).
CREATE INDEX idx_orders_placed ON orders (placed_at);

-- Q: live board of active orders ("all orders still 'preparing'").
CREATE INDEX idx_orders_status_placed ON orders (status, placed_at);

-- Q: assign_rider looks for available riders.
CREATE INDEX idx_riders_status ON riders (status);

-- Q: show a restaurant's menu, only available items, grouped by category.
CREATE INDEX idx_menu_items_restaurant_avail ON menu_items (restaurant_id, is_available, category_id);

-- Q: status timeline of one order, in time order.
-- Covers the FK on order_id as well.
CREATE INDEX idx_history_order_changed ON order_status_history (order_id, changed_at);

-- -----------------------------------------------------------------------------
-- Rollback (return to the "before" state).
-- Note: when a composite index starts with an FK column, InnoDB silently drops
-- the FK's auto-created index. MySQL then refuses to drop the composite one
-- (error 1553) until a plain FK index exists again, hence the CREATEs first.
-- CREATE INDEX fk_orders_restaurant ON orders (restaurant_id);
-- CREATE INDEX fk_orders_customer   ON orders (customer_id);
-- CREATE INDEX fk_history_order     ON order_status_history (order_id);
-- CREATE INDEX fk_menu_items_restaurant ON menu_items (restaurant_id);  -- only if uq_menu_items_restaurant_name is gone
-- DROP INDEX idx_orders_restaurant_placed   ON orders;
-- DROP INDEX idx_orders_customer_placed     ON orders;
-- DROP INDEX idx_orders_placed              ON orders;
-- DROP INDEX idx_orders_status_placed       ON orders;
-- DROP INDEX idx_riders_status              ON riders;
-- DROP INDEX idx_menu_items_restaurant_avail ON menu_items;
-- DROP INDEX idx_history_order_changed      ON order_status_history;
-- Simplest full rollback: re-run schema.sql + generate_data.py (seeded, identical data).
-- -----------------------------------------------------------------------------
