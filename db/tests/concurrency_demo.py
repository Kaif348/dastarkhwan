#!/usr/bin/env python3
"""
One-command version of the two-terminal assign_rider concurrency test
(manual version: db/tests/concurrency_assign_rider.md).

    python db/tests/concurrency_demo.py

Uses two real MySQL connections (= two sessions), with session A running
in a background thread:

  Scenario 1  different orders at the same time
      A: SET @assign_rider_sleep = 15; CALL assign_rider(o1)  (holds its locks 15 s)
      B: (1 s later)                   CALL assign_rider(o2)
      PASS if B returns at once with the Far rider (it SKIPs A's locked Near
      rider instead of waiting) and A gets the Near rider after ~15 s.

  Scenario 2  the same order from both sessions
      A: sleep 15, CALL assign_rider(o1)
      B: (1 s later) CALL assign_rider(o1)
      PASS if B blocks on A's order-row lock and then fails with ERROR 1644
      "already has rider", leaving exactly one rider on the order.

Fixtures come from concurrency_setup.sql and are removed with
concurrency_cleanup.sql before and after each run. Exit code 0 = all PASS.
"""
import configparser
import re
import sys
import threading
import time
from pathlib import Path

import pymysql

ROOT = Path(__file__).resolve().parents[2]
CNF_PATH = ROOT / "db" / "local.cnf"
SETUP_SQL = ROOT / "db" / "tests" / "concurrency_setup.sql"
CLEANUP_SQL = ROOT / "db" / "tests" / "concurrency_cleanup.sql"
SLEEP_S = 15          # how long session A holds its locks
B_DELAY_S = 1         # B starts this long after A
TEST_EMAIL = "cc.customer@tests.invalid"


def read_cnf(path: Path) -> dict:
    """[client] section of the MySQL option file (same file the mysql CLI uses)."""
    if not path.exists():
        sys.exit(f"Missing {path}")
    cp = configparser.RawConfigParser(allow_no_value=True)
    cp.read(path, encoding="utf-8-sig")
    c = cp["client"]
    strip = lambda v: v.strip().strip('"').strip("'") if v else v
    return {"host": strip(c.get("host", "127.0.0.1")), "port": int(c.get("port", 3306)),
            "user": strip(c.get("user")), "password": strip(c.get("password", ""))}


def connect():
    # init_command: Pakistan time (UTC+5), the same clock the API sessions use
    return pymysql.connect(**read_cnf(CNF_PATH), database="food_delivery",
                           charset="utf8mb4", autocommit=True, init_command="SET time_zone = '+05:00'")


def run_sql_file(conn, path: Path):
    """Run a plain SQL script (no DELIMITER blocks). Comment lines and the
    mysql-client-only SOURCE command are skipped; cleanup is run explicitly."""
    lines = [ln for ln in path.read_text(encoding="utf-8").splitlines()
             if not ln.lstrip().startswith("--") and not ln.lstrip().upper().startswith("SOURCE ")]
    with conn.cursor() as cur:
        for stmt in re.split(r";\s*(?:\n|$)", "\n".join(lines)):
            if stmt.strip():
                cur.execute(stmt)
                while cur.nextset():      # drain extra result sets from CALL
                    pass


def fresh_fixtures(conn) -> dict:
    run_sql_file(conn, CLEANUP_SQL)
    run_sql_file(conn, SETUP_SQL)
    with conn.cursor() as cur:
        cur.execute("""SELECT o.order_id FROM orders o JOIN users c ON c.user_id = o.customer_id
                        WHERE c.email = %s ORDER BY o.order_id""", (TEST_EMAIL,))
        orders = [r[0] for r in cur.fetchall()]
        cur.execute("SELECT full_name, rider_id FROM riders WHERE full_name IN ('TST Rider Near', 'TST Rider Far')")
        riders = dict(cur.fetchall())
    return {"o1": orders[0], "o2": orders[1], "near": riders["TST Rider Near"], "far": riders["TST Rider Far"]}


def assign(conn, order_id: int, sleep_s: int | None, out: dict):
    """CALL assign_rider in this connection's session; record rider/error/time."""
    t0 = time.perf_counter()
    out.update(rider=None, errno=None, error=None)
    try:
        with conn.cursor() as cur:
            cur.execute("SET @assign_rider_sleep = %s", (sleep_s,))
            cur.execute("CALL assign_rider(%s, @r)", (order_id,))
            cur.execute("SELECT @r")
            out["rider"] = cur.fetchone()[0]
    except pymysql.MySQLError as e:
        out["errno"], out["error"] = e.args[0], e.args[1]
    out["secs"] = time.perf_counter() - t0


def run_pair(order_a: int, order_b: int):
    """Session A in a thread (holding locks SLEEP_S), session B 1 s later in main thread."""
    conn_a, conn_b = connect(), connect()
    try:
        with conn_a.cursor() as ca, conn_b.cursor() as cb:
            ca.execute("SELECT CONNECTION_ID()"); cb.execute("SELECT CONNECTION_ID()")
            ids = (ca.fetchone()[0], cb.fetchone()[0])
        res_a, res_b = {}, {}
        t = threading.Thread(target=assign, args=(conn_a, order_a, SLEEP_S, res_a))
        t.start()
        time.sleep(B_DELAY_S)
        assign(conn_b, order_b, None, res_b)
        t.join()
        return ids, res_a, res_b
    finally:
        conn_a.close(); conn_b.close()


def show(label, conn_id, res, names):
    who = (f"rider {res['rider']} ({names.get(res['rider'], 'other')})" if res["rider"]
           else f"ERROR {res['errno']}: {res['error']}")
    print(f"  Session {label} (connection {conn_id}): {who:<55} took {res['secs']:5.2f} s")


def check(desc, ok):
    print(f"    [{'ok' if ok else 'XX'}] {desc}")
    return ok


def scenario_1(ctl) -> bool:
    print("\n=== Scenario 1: two DIFFERENT orders at the same time (SKIP LOCKED) ===")
    f = fresh_fixtures(ctl)
    names = {f["near"]: "Near", f["far"]: "Far"}
    print(f"  orders o1={f['o1']} o2={f['o2']} | riders Near={f['near']} Far={f['far']}")
    print(f"  A: assign_rider(o1) holding locks {SLEEP_S} s ... B starts {B_DELAY_S} s later: assign_rider(o2)")
    ids, a, b = run_pair(f["o1"], f["o2"])
    show("A", ids[0], a, names); show("B", ids[1], b, names)
    with ctl.cursor() as cur:
        cur.execute("SELECT order_id, rider_id FROM orders WHERE order_id IN (%s, %s)", (f["o1"], f["o2"]))
        db = dict(cur.fetchall())
        cur.execute("SELECT COUNT(*) FROM riders WHERE rider_id IN (%s, %s) AND status = 'busy'", (f["near"], f["far"]))
        busy = cur.fetchone()[0]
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
    ids, a, b = run_pair(f["o1"], f["o1"])
    show("A", ids[0], a, names); show("B", ids[1], b, names)
    with ctl.cursor() as cur:
        cur.execute("SELECT rider_id FROM orders WHERE order_id = %s", (f["o1"],))
        rider_on_order = cur.fetchone()[0]
        cur.execute("SELECT status FROM riders WHERE rider_id = %s", (f["far"],))
        far_status = cur.fetchone()[0]
    print("  checks:")
    ok = all([
        check("A got the Near rider", a["rider"] == f["near"]),
        check("B failed with ERROR 1644", b["errno"] == 1644),
        check("B's message says 'already has rider'", "already has rider" in (b["error"] or "")),
        check(f"B was blocked until A committed (~{SLEEP_S - B_DELAY_S} s, was {b['secs']:.2f} s)",
              b["secs"] >= SLEEP_S - B_DELAY_S - 1),
        check("DB: order has exactly the Near rider", rider_on_order == f["near"]),
        check("DB: Far rider untouched (still available)", far_status == "available"),
    ])
    print(f"  Scenario 2: {'PASS' if ok else 'FAIL'}")
    return ok


def main():
    ctl = connect()        # control connection: fixtures + verification only
    try:
        results = [scenario_1(ctl), scenario_2(ctl)]
    finally:
        run_sql_file(ctl, CLEANUP_SQL)
        with ctl.cursor() as cur:
            cur.execute("SELECT COUNT(*) FROM riders WHERE status = 'busy'")
            left_busy = cur.fetchone()[0]
        ctl.close()
        print(f"\nCleanup done (riders left busy: {left_busy}).")
    print("\n" + "=" * 40)
    print(f"Scenario 1 (different orders): {'PASS' if results[0] else 'FAIL'}")
    print(f"Scenario 2 (same order):       {'PASS' if results[1] else 'FAIL'}")
    print("OVERALL:", "PASS" if all(results) else "FAIL")
    sys.exit(0 if all(results) else 1)


if __name__ == "__main__":
    main()
