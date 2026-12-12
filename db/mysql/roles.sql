-- =============================================================================
-- Food Delivery - database roles (least privilege) + one test user per role
-- Run after schema.sql, procedures.sql, triggers.sql, views.sql.
-- Then:  roles_assign.sql (gives each test user its role)
-- Test:  python db/tests/test_roles.py   (allowed + denied query per role)
--
-- Idea: users get PRIVILEGES THROUGH ROLES, never directly. Each role gets only
-- what that job needs. Wherever possible, access goes through views and stored
-- procedures instead of the base tables:
--   * a procedure runs with its DEFINER's rights (SQL SECURITY DEFINER), so a
--     customer with only EXECUTE on place_order can create an order through all
--     its checks but cannot INSERT into orders directly;
--   * a view exposes only the columns/rows it selects.
--
-- The test users below are for demonstrating the roles only. Their passwords
-- are in this file on purpose (they cannot do anything outside food_delivery
-- and only from localhost). Drop them with the block at the bottom.
-- =============================================================================
USE food_delivery;

-- 1. Start clean (re-runnable).
DROP USER IF EXISTS 'fd_customer'@'localhost', 'fd_owner'@'localhost',
                    'fd_rider'@'localhost', 'fd_admin'@'localhost';
DROP ROLE IF EXISTS customer_role, owner_role, rider_role, admin_role;

-- 2. Create the roles.
CREATE ROLE customer_role, owner_role, rider_role, admin_role;

-- 3. customer_role: browse the menu, place orders, check promos, write reviews.
GRANT SELECT  ON food_delivery.v_restaurant_menu TO customer_role;
GRANT EXECUTE ON PROCEDURE food_delivery.place_order TO customer_role;
GRANT EXECUTE ON PROCEDURE food_delivery.check_promo TO customer_role;
GRANT INSERT  ON food_delivery.reviews TO customer_role;
-- NOT granted: any base table such as users, payments, orders.

-- 4. owner_role: see live orders + daily sales, manage menu items, move order
--    status, assign riders. Column-level grants on orders: an owner may read
--    the id/restaurant/status/rider columns and change ONLY status.
GRANT SELECT ON food_delivery.v_active_orders  TO owner_role;
GRANT SELECT ON food_delivery.v_daily_sales    TO owner_role;
GRANT SELECT ON food_delivery.v_restaurant_menu TO owner_role;
GRANT SELECT, INSERT, UPDATE ON food_delivery.menu_items TO owner_role;
-- owners need the category lookup table to add or edit menu items
GRANT SELECT ON food_delivery.menu_category TO owner_role;
GRANT SELECT (order_id, restaurant_id, status, rider_id), UPDATE (status) ON food_delivery.orders TO owner_role;
GRANT EXECUTE ON PROCEDURE food_delivery.assign_rider TO owner_role;
-- NOT granted: DELETE anywhere, users, payments, changing order totals.

-- 5. rider_role: see live orders, move status (picked_up/delivered), update own location.
GRANT SELECT ON food_delivery.v_active_orders TO rider_role;
GRANT SELECT (order_id, status, rider_id), UPDATE (status) ON food_delivery.orders TO rider_role;
GRANT SELECT (rider_id, status), UPDATE (lat, lng) ON food_delivery.riders TO rider_role;
-- NOT granted: menu, payments, users, any other order column.

-- 6. admin_role: read everything (reports), manage promotions.
GRANT SELECT ON food_delivery.* TO admin_role;
GRANT INSERT, UPDATE, DELETE ON food_delivery.promotions TO admin_role;
-- NOT granted: DROP/ALTER (schema changes) or deleting business data.

-- 7. One test user per role (no privileges of their own).
--    Giving them their role is in roles_assign.sql, because GRANT <role> TO <user>
--    needs the ROLE_ADMIN privilege (see DECISIONS.md D16 / admin_once.sql).
CREATE USER 'fd_customer'@'localhost' IDENTIFIED BY 'Customer#Role1';
CREATE USER 'fd_owner'@'localhost'    IDENTIFIED BY 'Owner#Role1';
CREATE USER 'fd_rider'@'localhost'    IDENTIFIED BY 'Rider#Role1';
CREATE USER 'fd_admin'@'localhost'    IDENTIFIED BY 'Admin#Role1';

-- 8. To see what a user can do, log in as that user and run SHOW GRANTS;
--    (SHOW GRANTS FOR <role> needs read access to mysql.user, which the
--    project account does not have). db/tests/test_roles.py prints them.

-- To remove the test users and roles:
-- DROP USER IF EXISTS 'fd_customer'@'localhost', 'fd_owner'@'localhost', 'fd_rider'@'localhost', 'fd_admin'@'localhost';
-- DROP ROLE IF EXISTS customer_role, owner_role, rider_role, admin_role;
