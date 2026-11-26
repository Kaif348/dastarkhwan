-- =============================================================================
-- Give each test user its role and make that role active at login.
-- Needs ROLE_ADMIN (or WITH ADMIN OPTION on the roles). fooddb_app does not
-- have it by default: an administrator runs db/admin_once.sql ONE time.
-- (db/tests/test_roles.py runs this file and, if it is refused, falls back to
--  copying each role's grants onto its test user so the tests still run.)
-- =============================================================================
GRANT customer_role TO 'fd_customer'@'localhost';
GRANT owner_role    TO 'fd_owner'@'localhost';
GRANT rider_role    TO 'fd_rider'@'localhost';
GRANT admin_role    TO 'fd_admin'@'localhost';
SET DEFAULT ROLE customer_role TO 'fd_customer'@'localhost';
SET DEFAULT ROLE owner_role    TO 'fd_owner'@'localhost';
SET DEFAULT ROLE rider_role    TO 'fd_rider'@'localhost';
SET DEFAULT ROLE admin_role    TO 'fd_admin'@'localhost';
