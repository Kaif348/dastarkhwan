#!/usr/bin/env python3
"""
Role test: for every role, log in as its test user and show ONE ALLOWED and
ONE (or more) DENIED query.

    python db/tests/test_roles.py

Steps
 1. (re)create roles + test users by running db/roles.sql as fooddb_app.
 2. give each test user its role with db/roles_assign.sql.
    That needs ROLE_ADMIN. If MySQL refuses (ERROR 1227), FALLBACK: copy the
    role's GRANT lines from roles.sql onto the test user directly, so the very
    same privilege set is tested. (Run db/admin_once.sql as an admin once to
    use real role assignment.)
 3. connect as each test user, print SHOW GRANTS, run the allowed and denied
    queries, PASS if allowed works and denied fails with a privilege error.
"""
import configparser
import re
import sys
from pathlib import Path

import pymysql

ROOT = Path(__file__).resolve().parents[2]
ROLES_SQL = ROOT / "db" / "roles.sql"
ASSIGN_SQL = ROOT / "db" / "roles_assign.sql"
DENIED = {1142: "table access denied", 1143: "column access denied", 1370: "execute denied", 1044: "db access denied"}

USERS = {  # role -> (test user, password)  (same as roles.sql)
    "customer_role": ("fd_customer", "Customer#Role1"),
    "owner_role": ("fd_owner", "Owner#Role1"),
    "rider_role": ("fd_rider", "Rider#Role1"),
    "admin_role": ("fd_admin", "Admin#Role1"),
}

# role -> list of (description, sql, should_be_allowed)
CASES = {
    "customer_role": [
        ("browse the menu view", "SELECT restaurant_name, item_name, price FROM v_restaurant_menu LIMIT 2", True),
        ("check a promo via procedure", "CALL check_promo('WELCOME10', 38, 2000.00, @p, @d)", True),
        ("read other customers' data (users table)", "SELECT full_name, email FROM users WHERE role = 'customer' LIMIT 1", False),
        ("insert an order directly (bypassing place_order)",
         "INSERT INTO orders (customer_id, restaurant_id, address_id, subtotal, total, distance_km, estimated_minutes) VALUES (1,1,1,1,1,1,1)", False),
    ],
    "owner_role": [
        ("live orders view", "SELECT order_id, status, restaurant_name FROM v_active_orders LIMIT 2", True),
        ("read allowed order columns", "SELECT order_id, status FROM orders WHERE restaurant_id = 38 LIMIT 1", True),
        ("change an order total (column not granted)", "UPDATE orders SET total = 0 WHERE order_id = -1", False),
        ("read payments", "SELECT * FROM payments LIMIT 1", False),
    ],
    "rider_role": [
        ("live orders view", "SELECT order_id, status FROM v_active_orders LIMIT 2", True),
        ("update own location columns", "UPDATE riders SET lat = 31.52, lng = 74.35 WHERE rider_id = -1", True),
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


def cnf():
    cp = configparser.RawConfigParser(allow_no_value=True)
    cp.read(ROOT / "db" / "local.cnf", encoding="utf-8-sig")
    c = cp["client"]
    s = lambda v: v.strip().strip('"').strip("'")
    return {"host": s(c.get("host", "127.0.0.1")), "port": int(c.get("port", 3306)),
            "user": s(c.get("user")), "password": s(c.get("password"))}


def statements(path):
    lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if not ln.lstrip().startswith("--")]
    return [st.strip() for st in re.split(r";\s*(?:\n|$)", "\n".join(lines)) if st.strip()]


def main():
    base = cnf()
    admin = pymysql.connect(**base, database="food_delivery", autocommit=True)
    with admin.cursor() as cur:
        for st in statements(ROLES_SQL):
            cur.execute(st)
        print("roles.sql applied: 4 roles, 4 test users")
        try:
            for st in statements(ASSIGN_SQL):
                cur.execute(st)
            mode = "ROLES (GRANT role TO user)"
        except pymysql.MySQLError as e:
            if e.args[0] != 1227:
                raise
            # Fallback: same privileges, granted directly. Source = roles.sql's GRANT lines.
            for st in statements(ROLES_SQL):
                m = re.match(r"GRANT (.+) TO (customer_role|owner_role|rider_role|admin_role)$", st, re.S)
                if m:
                    user = USERS[m.group(2)][0]
                    cur.execute(f"GRANT {m.group(1)} TO '{user}'@'localhost'")
            mode = ("FALLBACK: roles_assign.sql refused (ERROR 1227, needs ROLE_ADMIN), so each role's "
                    "GRANT lines from roles.sql were applied directly to its test user")
    admin.close()
    print(f"assignment mode: {mode}\n")

    results = []
    for role, (user, pw) in USERS.items():
        print(f"=== {role}  (login: {user}) ===")
        conn = pymysql.connect(host=base["host"], port=base["port"], user=user, password=pw,
                               database="food_delivery", autocommit=True)
        with conn.cursor() as cur:
            cur.execute("SHOW GRANTS")
            for (g,) in cur.fetchall():
                print("   grant:", g.replace("`", ""))
            for desc, sql, allowed in CASES[role]:
                try:
                    cur.execute(sql)
                    rows = cur.fetchall() if cur.description else []
                    outcome, ok = f"allowed ({len(rows)} row(s))", allowed
                except pymysql.MySQLError as e:
                    code = e.args[0]
                    label = DENIED.get(code)
                    outcome = f"DENIED {code} {label}" if label else f"error {code}: {e.args[1]}"
                    ok = (not allowed) and label is not None
                results.append(ok)
                want = "allow" if allowed else "deny "
                print(f"   {'PASS' if ok else 'FAIL'}  expect {want} | {desc:<48} -> {outcome}")
        conn.close()
        print()
    passed = sum(results)
    print(f"{passed}/{len(results)} passed")
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
