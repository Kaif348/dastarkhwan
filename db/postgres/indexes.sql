-- =============================================================================
-- Dastarkhwan - indexes
-- PRIMARY KEY and UNIQUE constraints already have theirs (schema.sql).
-- =============================================================================

-- ---- 1. Performance indexes: the same seven as the MySQL version ------------

-- Q: a restaurant's orders over a date range (dashboard, revenue per day).
-- Leftmost column = equality filter, second = range -> one index range scan.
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
CREATE INDEX idx_history_order_changed ON order_status_history (order_id, changed_at);

-- ---- 2. Foreign-key indexes -------------------------------------------------
-- InnoDB creates an index on every FK column by itself; PostgreSQL does not. Without
-- them a join on the FK, or deleting a parent row, scans the whole child table.
-- FKs already covered by the leftmost column of another index are left out:
-- orders.restaurant_id, orders.customer_id, order_status_history.order_id,
-- order_items.order_id, menu_items.restaurant_id, users.rider_id, and the
-- order_id of promo_redemption, payments and reviews.
CREATE INDEX idx_users_restaurant           ON users (restaurant_id);
CREATE INDEX idx_addresses_customer         ON addresses (customer_id);
CREATE INDEX idx_restaurant_cuisine_cuisine ON restaurant_cuisine (cuisine_id);   -- "restaurants serving cuisine X"
CREATE INDEX idx_menu_items_category        ON menu_items (category_id);
CREATE INDEX idx_promotions_restaurant      ON promotions (restaurant_id);
CREATE INDEX idx_orders_address             ON orders (address_id);
CREATE INDEX idx_orders_rider               ON orders (rider_id);
CREATE INDEX idx_promo_redemption_promo     ON promo_redemption (promo_id);
CREATE INDEX idx_order_items_item           ON order_items (item_id);
CREATE INDEX idx_item_association_assoc     ON item_association (associated_item_id);
