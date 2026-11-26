-- Run ONCE as a MySQL administrator (not part of the normal setup):
--   mysql -u root -p < db/admin_once.sql
-- Lets the project account hand roles to users (needed by roles_assign.sql).
GRANT ROLE_ADMIN ON *.* TO 'fooddb_app'@'localhost';
