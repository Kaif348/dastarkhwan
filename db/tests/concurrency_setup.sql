-- =============================================================================
-- Fixtures for the TWO-TERMINAL assign_rider concurrency test.
-- Full instructions: db/tests/concurrency_assign_rider.md
--
-- Run:     mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/concurrency_setup.sql
-- Cleanup: mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/concurrency_cleanup.sql
--
-- Creates (far outside the generated city, so no real rider is ever nearer):
--   * 1 restaurant, open 24h
--   * 2 riders: "TST Rider Near" (0 km) and "TST Rider Far" (~0.3 km)
--   * 3 orders, all 'accepted' and waiting for a rider
-- Re-runnable: removes any previous concurrency fixtures first.
-- =============================================================================
USE food_delivery;
-- Pakistan time (PKT = UTC+5, no daylight saving), the same clock the API sessions use.
SET time_zone = '+05:00';

SOURCE db/tests/concurrency_cleanup.sql

INSERT INTO users (full_name, email, phone, role) VALUES ('TST Concurrency', 'cc.customer@tests.invalid', '0300-0000010', 'customer');
SET @c = LAST_INSERT_ID();
INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
VALUES (@c, 'Home', '3 Test Street', 'Test Area', 32.000000, 74.800000, TRUE);
SET @a = LAST_INSERT_ID();
INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
VALUES ('TST Concurrency Kitchen', 'Test Area', 32.005000, 74.805000, '00:00', '00:00', 0.00);
SET @r = LAST_INSERT_ID();
INSERT INTO menu_items (restaurant_id, name, category_id, price) VALUES (@r, 'TST Meal', 1, 650.00);
SET @cart = JSON_ARRAY(JSON_OBJECT('item_id', LAST_INSERT_ID()));

INSERT INTO riders (full_name, phone, vehicle, status, lat, lng) VALUES
  ('TST Rider Near', '0300-0000011', 'scooter', 'available', 32.005000, 74.805000),
  ('TST Rider Far',  '0300-0000012', 'bike',    'available', 32.007500, 74.805000);

CALL place_order(@c, @r, @a, @cart, NULL, 'card', @o1);
CALL place_order(@c, @r, @a, @cart, NULL, 'card', @o2);
CALL place_order(@c, @r, @a, @cart, NULL, 'card', @o3);
UPDATE orders SET status = 'accepted' WHERE order_id IN (@o1, @o2, @o3);

SELECT 'orders' AS what, order_id AS id, status, rider_id FROM orders WHERE customer_id = @c
UNION ALL
SELECT 'riders', rider_id, status, NULL FROM riders WHERE full_name LIKE 'TST Rider%';
