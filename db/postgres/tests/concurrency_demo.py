#!/usr/bin/env python3
"""
Two-session concurrency test for assign_rider.

    python db/postgres/tests/concurrency_demo.py

Uses two real PostgreSQL connections (= two sessions), with session A running
in a background thread:

  Scenario 1  different orders at the same time
      A: SET app.assign_rider_sleep = '15'; SELECT assign_rider(o1)  (holds its locks 15 s)
      B: (1 s later)                        SELECT assign_rider(o2)
      PASS if B returns at once with the Far rider (it SKIPs A's locked Near
      rider instead of waiting) and A gets the Near rider after ~15 s.

  Scenario 2  the same order from both sessions
      A: sleep 15, SELECT assign_rider(o1)
      B: (1 s later) SELECT assign_rider(o1)
      PASS if B blocks on A's order-row lock and then fails with SQLSTATE P0001
      "already has rider", leaving exactly one rider on the order.

The fixtures must be committed (two sessions have to see them); they are removed
before and after each run. Exit code 0 = all PASS.
"""
import json
import sys
import threading
import time
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "ml"))
from db_util import connect, target   # noqa: E402

SLEEP_S = 15          # how long session A holds its locks
B_DELAY_S = 1         # B starts this long after A
TEST_EMAIL = "cc.customer@tests.invalid"


def cleanup(conn):
    with conn.transaction():
        # Free any rider (test OR real) still held by an unfinished fixture order,
        # otherwise deleting the order would leave that rider stuck as 'busy'.
        conn.execute("""UPDATE riders r SET status = 'available' FROM orders o JOIN users c ON c.user_id = o.customer_id
                         WHERE o.rider_id = r.rider_id AND c.email = %s
                           AND o.status NOT IN ('delivered', 'cancelled') AND r.status = 'busy'""", (TEST_EMAIL,))
        conn.execute("DELETE FROM orders o USING users c WHERE c.user_id = o.customer_id AND c.email = %s", (TEST_EMAIL,))
        conn.execute("DELETE FROM restaurants WHERE name = 'TST Concurrency Kitchen'")
        conn.execute("DELETE FROM riders WHERE full_name IN ('TST Rider Near', 'TST Rider Far')")
        conn.execute("DELETE FROM users WHERE email = %s", (TEST_EMAIL,))


def fresh_fixtures(conn) -> dict:
    """One 24h restaurant, two riders (0 km and ~0.3 km away) and two accepted orders, far
    outside the generated city so no real rider is ever nearer."""
    cleanup(conn)

    def one(sql, params=()):
        return conn.execute(sql, params).fetchone()[0]

    with conn.transaction():
        c = one("INSERT INTO users (full_name, email, phone, role) VALUES ('TST Concurrency', %s, '0300-0000010', 'customer') RETURNING user_id", (TEST_EMAIL,))
        a = one("""INSERT INTO addresses (customer_id, label, line1, area, lat, lng, is_default)
                   VALUES (%s, 'Home', '3 Test Street', 'Test Area', 32.0, 74.8, TRUE) RETURNING address_id""", (c,))
        r = one("""INSERT INTO restaurants (name, area, lat, lng, opens_at, closes_at, min_order)
                   VALUES ('TST Concurrency Kitchen', 'Test Area', 32.005, 74.805, '00:00', '00:00', 0) RETURNING restaurant_id""")
        item = one("INSERT INTO menu_items (restaurant_id, name, category_id, price) VALUES (%s, 'TST Meal', 1, 650) RETURNING item_id", (r,))
        rider = "INSERT INTO riders (full_name, phone, vehicle, status, lat, lng) VALUES (%s, %s, %s, 'available', %s, 74.805) RETURNING rider_id"
        near = one(rider, ("TST Rider Near", "0300-0000011", "scooter", 32.005))
        far = one(rider, ("TST Rider Far", "0300-0000012", "bike", 32.0075))
        cart = json.dumps([{"item_id": item}])
        o1, o2 = (one("SELECT place_order(%s, %s, %s, %s, NULL, 'card')", (c, r, a, cart)) for _ in range(2))
        conn.execute("UPDATE orders SET status = 'accepted' WHERE order_id IN (%s, %s)", (o1, o2))
    return {"o1": o1, "o2": o2, "near": near, "far": far}


def assign(conn, order_id: int, sleep_s: int, out: dict):
    """SELECT assign_rider in this connection's session; record rider/error/time."""
    t0 = time.perf_counter()
    out.update(rider=None, state=None, error=None)
    try:
        # Both statements in one transaction: the setting (SET LOCAL) then also works
        # behind a connection pooler, and the locks are held until COMMIT.
        with conn.transaction():
            conn.execute("SELECT set_config('app.assign_rider_sleep', %s, true)", (str(sleep_s),))
            out["rider"] = conn.execute("SELECT assign_rider(%s)", (order_id,)).fetchone()[0]
    except psycopg.Error as e:
        out["state"], out["error"] = e.sqlstate, e.diag.message_primary
    out["secs"] = time.perf_counter() - t0


def run_pair(order_a: int, order_b: int):
    """Session A in a thread (holding locks SLEEP_S), session B 1 s later in main thread."""
    with connect(autocommit=True) as conn_a, connect(autocommit=True) as conn_b:
        pids = [c.execute("SELECT pg_backend_pid()").fetchone()[0] for c in (conn_a, conn_b)]
        res_a, res_b = {}, {}
        t = threading.Thread(target=assign, args=(conn_a, order_a, SLEEP_S, res_a))
        t.start()
        time.sleep(B_DELAY_S)
        assign(conn_b, order_b, 0, res_b)
        t.join()
        return pids, res_a, res_b


def show(label, pid, res, names):
    who = (f"rider {res['rider']} ({names.get(res['rider'], 'other')})" if res["rider"]
           else f"ERROR {res['state']}: {res['error']}")
    print(f"  Session {label} (backend {pid}): {who:<55} took {res['secs']:5.2f} s")


def check(desc, ok):
    print(f"    [{'ok' if ok else 'XX'}] {desc}")
    return ok


def scenario_1(ctl) -> bool:
    print("\n=== Scenario 1: two DIFFERENT orders at the same time (SKIP LOCKED) ===")
    f = fresh_fixtures(ctl)
    names = {f["near"]: "Near", f["far"]: "Far"}
    print(f"  orders o1={f['o1']} o2={f['o2']} | riders Near={f['near']} Far={f['far']}")
    print(f"  A: assign_rider(o1) holding locks {SLEEP_S} s ... B starts {B_DELAY_S} s later: assign_rider(o2)")
    pids, a, b = run_pair(f["o1"], f["o2"])
    show("A", pids[0], a, names); show("B", pids[1], b, names)
    db = dict(ctl.execute("SELECT order_id, rider_id FROM orders WHERE order_id IN (%s, %s)", (f["o1"], f["o2"])).fetchall())
    busy = ctl.execute("SELECT COUNT(*) FROM riders WHERE rider_id IN (%s, %s) AND status = 'busy'", (f["near"], f["far"])).fetchone()[0]
    print("  checks:")
    ok = all([
        check("A got the Near rider", a["rider"] == f["near"]),
        check("B got the Far rider (skipped A's locked row)", b["rider"] == f["far"]),
        check(f"B did not wait for A (< 2 s, was {b['secs']:.2f} s)", b["secs"] < 2),
        check(f"A really held its locks (>= {SLEEP_S - 1} s)", a["secs"] >= SLEEP_S - 1),
        check("DB: each order has its own rider", db == {f["o1"]: f["near"], f["o2"]: f["far"]}),
        check("DB: both riders now busy", busy == 2),
    ])
    print(f"  Scenario 1: {'PASS' if ok else 'FAIL'}")
    return ok


def scenario_2(ctl) -> bool:
    print("\n=== Scenario 2: the SAME order from both sessions (order row lock) ===")
    f = fresh_fixtures(ctl)
    names = {f["near"]: "Near", f["far"]: "Far"}
    print(f"  order o1={f['o1']} | riders Near={f['near']} Far={f['far']}")
    print(f"  A: assign_rider(o1) holding locks {SLEEP_S} s ... B starts {B_DELAY_S} s later: assign_rider(o1)")
    pids, a, b = run_pair(f["o1"], f["o1"])
    show("A", pids[0], a, names); show("B", pids[1], b, names)
    rider_on_order = ctl.execute("SELECT rider_id FROM orders WHERE order_id = %s", (f["o1"],)).fetchone()[0]
    far_status = ctl.execute("SELECT status FROM riders WHERE rider_id = %s", (f["far"],)).fetchone()[0]
    print("  checks:")
    ok = all([
        check("A got the Near rider", a["rider"] == f["near"]),
        check("B failed with SQLSTATE P0001", b["state"] == "P0001"),
        check("B's message says 'already has rider'", "already has rider" in (b["error"] or "")),
        check(f"B was blocked until A committed (~{SLEEP_S - B_DELAY_S} s, was {b['secs']:.2f} s)",
              b["secs"] >= SLEEP_S - B_DELAY_S - 1),
        check("DB: order has exactly the Near rider", rider_on_order == f["near"]),
        check("DB: Far rider untouched (still available)", far_status == "available"),
    ])
    print(f"  Scenario 2: {'PASS' if ok else 'FAIL'}")
    return ok


def main():
    print(f"Database: {target()}")
    with connect(autocommit=True) as ctl:        # control connection: fixtures + verification only
        try:
            results = [scenario_1(ctl), scenario_2(ctl)]
        finally:
            cleanup(ctl)
            left_busy = ctl.execute("SELECT COUNT(*) FROM riders WHERE status = 'busy'").fetchone()[0]
            print(f"\nCleanup done (riders left busy: {left_busy}).")
    print("\n" + "=" * 40)
    print(f"Scenario 1 (different orders): {'PASS' if results[0] else 'FAIL'}")
    print(f"Scenario 2 (same order):       {'PASS' if results[1] else 'FAIL'}")
    print("OVERALL:", "PASS" if all(results) else "FAIL")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
