-- =============================================================================
-- Dastarkhwan - database roles (least privilege)
-- Run last, after schema, functions, triggers, views, indexes and ml.
-- Test: python db/postgres/tests/test_roles.py   (allowed + denied queries per role)
--
-- The same four roles with the same rights as the MySQL version. Each gets only what
-- that job needs, and wherever possible through views and functions instead of the base
-- tables:
--   * place_order, check_promo, assign_rider are SECURITY DEFINER, so a customer with
--     only EXECUTE can create an order through all its checks but cannot INSERT into
--     orders directly;
--   * a view runs with its owner's rights and exposes only what it selects.
--
-- The roles are NOLOGIN: they are groups of rights. A login gets one with
-- GRANT owner_role TO some_login.
-- No test logins are created here. The MySQL version had four with known passwords,
-- limited to 'localhost'; a Neon database is on the internet. The role test makes its
-- own short-lived logins with random passwords and drops them again.
--
-- Neon:
--   * the project owner is not a superuser but may create roles, which is all this needs;
--   * roles belong to the whole server (a Neon branch), not to one database. They may
--     already exist, so they are created only when missing;
--   * a login created with SQL needs a strong password (Neon rejects weak ones);
--   * roles created in the Neon console are members of neon_superuser and could read
--     everything. For a least-privilege login use SQL: CREATE ROLE ... LOGIN PASSWORD ...
-- =============================================================================

-- 1. Create the roles that are missing.
DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['customer_role', 'owner_role', 'rider_role', 'admin_role'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN', r);
    END IF;
  END LOOP;
END $$;

-- 2. PostgreSQL lets everybody (PUBLIC) execute a new function. Take that away from the
--    ones that run with the owner's rights; MySQL gives nothing by default.
REVOKE EXECUTE ON FUNCTION place_order, check_promo, assign_rider, refresh_restaurant_rating FROM PUBLIC;

-- 3. Everyone needs to "enter" the schema before any table right counts.
GRANT USAGE ON SCHEMA public TO customer_role, owner_role, rider_role, admin_role;

-- 4. customer_role: browse the menu, place orders, check promos, write reviews.
GRANT SELECT  ON v_restaurant_menu TO customer_role;
GRANT EXECUTE ON FUNCTION place_order, check_promo TO customer_role;
GRANT INSERT  ON reviews TO customer_role;
-- NOT granted: any base table such as users, payments, orders.

-- 5. owner_role: see live orders + daily sales, manage menu items, move order
--    status, assign riders. Column-level grants on orders: an owner may read
--    the id/restaurant/status/rider columns and change ONLY status.
GRANT SELECT ON v_active_orders, v_daily_sales, v_restaurant_menu TO owner_role;
GRANT SELECT, INSERT, UPDATE ON menu_items TO owner_role;
GRANT SELECT ON menu_category TO owner_role;          -- needed to add or edit menu items
GRANT SELECT (order_id, restaurant_id, status, rider_id), UPDATE (status) ON orders TO owner_role;
GRANT EXECUTE ON FUNCTION assign_rider TO owner_role;
-- NOT granted: DELETE anywhere, users, payments, changing order totals.

-- 6. rider_role: see live orders, move status (picked_up/delivered), update own location.
GRANT SELECT ON v_active_orders TO rider_role;
GRANT SELECT (order_id, status, rider_id), UPDATE (status) ON orders TO rider_role;
GRANT SELECT (rider_id, status), UPDATE (lat, lng) ON riders TO rider_role;
-- NOT granted: menu, payments, users, any other order column.

-- 7. admin_role: read everything (reports), manage promotions.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO admin_role;          -- includes views
GRANT INSERT, UPDATE, DELETE ON promotions TO admin_role;
-- NOT granted: DROP/ALTER (schema changes) or deleting business data.

-- To remove the roles completely (after drop.sql, so that nothing depends on them):
-- REVOKE ALL ON SCHEMA public FROM customer_role, owner_role, rider_role, admin_role;
-- DROP ROLE customer_role, owner_role, rider_role, admin_role;
