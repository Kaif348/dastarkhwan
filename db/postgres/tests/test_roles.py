#!/usr/bin/env python3
"""
Role test: for every role, log in as a user that has only that role and show
ALLOWED and DENIED queries.

    python db/postgres/tests/test_roles.py

Steps
 1. create four short-lived logins (fd_customer, ...) with random passwords and give each
    its role with GRANT. The roles themselves come from db/postgres/roles.sql.
 2. connect as each login, print its rights, run the allowed and denied queries:
    PASS if allowed works and denied fails with "insufficient privilege" (SQLSTATE 42501).
 3. drop the logins again, also after an error.
"""
import secrets
import sys
from pathlib import Path

import psycopg
from psycopg import errors, sql

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "ml"))
from db_util import connect, target   # noqa: E402

USERS = {"customer_role": "fd_customer", "owner_role": "fd_owner", "rider_role": "fd_rider", "admin_role": "fd_admin"}

# role -> list of (description, sql, should_be_allowed)
CASES = {
    "customer_role": [
        ("browse the menu view", "SELECT restaurant_name, item_name, price FROM v_restaurant_menu LIMIT 2", True),
        ("check a promo via function", "SELECT * FROM check_promo('WELCOME10', 38, 2000.00)", True),
        ("read other customers' data (users table)", "SELECT full_name, email FROM users WHERE role = 'customer' LIMIT 1", False),
        ("insert an order directly (bypassing place_order)",
         "INSERT INTO orders (customer_id, restaurant_id, address_id, subtotal, total, distance_km, estimated_minutes) VALUES (1,1,1,1,1,1,1)", False),
        ("assign a rider (not their function)", "SELECT assign_rider(1)", False),
    ],
    "owner_role": [
        ("live orders view", "SELECT order_id, status, restaurant_name FROM v_active_orders LIMIT 2", True),
        ("read allowed order columns", "SELECT order_id, status FROM orders WHERE restaurant_id = 38 LIMIT 1", True),
        ("change an order total (column not granted)", "UPDATE orders SET total = 0 WHERE order_id = -1", False),
        ("read payments", "SELECT * FROM payments LIMIT 1", False),
    ],
    "rider_role": [
        ("live orders view", "SELECT order_id, status FROM v_active_orders LIMIT 2", True),
        ("update own location columns", "UPDATE riders SET lat = 33.70, lng = 73.05 WHERE rider_id = -1", True),
        ("read the menu table", "SELECT * FROM menu_items LIMIT 1", False),
        ("change rider status column (not granted)", "UPDATE riders SET status = 'offline' WHERE rider_id = -1", False),
    ],
    "admin_role": [
        ("KPI view", "SELECT revenue, order_count, cancellation_rate_pct FROM v_kpi_summary", True),
        ("manage promotions", "UPDATE promotions SET is_active = is_active WHERE code = 'WELCOME10'", True),
        ("delete business data", "DELETE FROM orders WHERE order_id = -1", False),
        ("drop a table", "DROP TABLE reviews", False),
    ],
}

GRANTS_SQL = """
SELECT string_agg(DISTINCT privilege_type, ', ' ORDER BY privilege_type), table_name
  FROM information_schema.role_table_grants WHERE grantee = %s GROUP BY table_name
UNION ALL
SELECT privilege_type || ' (' || string_agg(column_name, ', ' ORDER BY column_name) || ')', table_name
  FROM information_schema.column_privileges p
 WHERE grantee = %s AND NOT EXISTS (SELECT 1 FROM information_schema.role_table_grants t
                                     WHERE t.grantee = p.grantee AND t.table_name = p.table_name
                                       AND t.privilege_type = p.privilege_type)
 GROUP BY privilege_type, table_name
UNION ALL
SELECT 'EXECUTE', routine_name FROM information_schema.role_routine_grants WHERE grantee = %s
 ORDER BY 2, 1"""


def drop_logins(cur):
    for login in USERS.values():
        cur.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(login)))


def main():
    admin = connect(autocommit=True)
    cur = admin.cursor()
    print(f"Database: {target()}")
    superuser = cur.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0]
    print(f"setup account is a superuser: {superuser} (on Neon it never is)\n")
    results = []
    try:
        drop_logins(cur)
        passwords = {}
        for role, login in USERS.items():
            passwords[role] = secrets.token_urlsafe(24)
            cur.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD {} IN ROLE {}").format(
                sql.Identifier(login), sql.Literal(passwords[role]), sql.Identifier(role)))

        for role, login in USERS.items():
            print(f"=== {role}  (login: {login}) ===")
            if role == "admin_role":
                print("   grant: SELECT on every table and view; INSERT, UPDATE, DELETE on promotions")
            else:
                for priv, obj in cur.execute(GRANTS_SQL, (role, role, role)).fetchall():
                    print(f"   grant: {priv} ON {obj}")
            conn = connect(autocommit=True, user=login, password=passwords[role])
            for desc, query, allowed in CASES[role]:
                try:
                    c = conn.execute(query)
                    outcome = f"allowed ({c.rowcount} row(s))"
                    ok = allowed
                except errors.InsufficientPrivilege as e:
                    outcome, ok = f"DENIED 42501 {e.diag.message_primary}", not allowed
                except psycopg.Error as e:
                    outcome, ok = f"error {e.sqlstate}: {e.diag.message_primary}", False
                results.append(ok)
                print(f"   {'PASS' if ok else 'FAIL'}  expect {'allow' if allowed else 'deny '} | {desc:<48} -> {outcome}")
            conn.close()
            print()
    finally:
        drop_logins(cur)
        admin.close()
    print(f"{sum(results)}/{len(results)} passed (test logins dropped)")
    sys.exit(0 if results and all(results) else 1)


if __name__ == "__main__":
    main()
