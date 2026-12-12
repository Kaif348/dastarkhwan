#!/usr/bin/env python3
"""
Rebuild EVERYTHING from scratch in the right order, then (optionally) run every test.

    python rebuild_all.py            # rebuild database + data + ML artefacts (~2 min)
    python rebuild_all.py --test     # ... and run all test suites (~3 more min)

Order (each step depends on the ones before it):
   1 db/schema.sql           tables (drops and recreates the database tables)
   2 data/generate_data.py   100k seeded orders (truncates users + item_association)
   3 db/indexes.sql          performance indexes
   4 db/procedures.sql       functions + procedures
   5 db/triggers.sql         triggers
   6 db/views.sql            reporting views
   7 server seed             demo logins (Demo@123)
   8 ml/fbt.py               "people also ordered" rules
   9 ml/train_eta.py         ETA model -> ml/models/eta_model.joblib
Roles are (re)created by the role test (db/tests/test_roles.py) in --test mode.
"""
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MYSQL = ["mysql", "--defaults-extra-file=db/local.cnf"]


def sql_file(path, db=True):
    def run():
        with open(ROOT / path, "rb") as f:
            return subprocess.run(MYSQL + (["food_delivery"] if db else []), stdin=f, cwd=ROOT).returncode
    return run


def sql_test(path):
    """Run a SQL test file. mysql exits 0 even when a test row says FAIL, so read
    the final 'passed failed total' line and fail the step if failed > 0."""
    def run():
        with open(ROOT / path, "rb") as f:
            p = subprocess.run(MYSQL + ["food_delivery"], stdin=f, cwd=ROOT, capture_output=True, text=True)
        print(p.stdout + p.stderr)
        lines = p.stdout.strip().splitlines()
        last = lines[-1].split() if lines else []          # e.g. ['16', '0', '16']
        if p.returncode != 0 or len(last) != 3 or not all(x.isdigit() for x in last):
            return p.returncode or 1
        passed, failed, total = map(int, last)
        print(f"{passed}/{total} passed, {failed} failed")
        return 0 if failed == 0 else 1
    return run


def cmd(args, cwd="."):
    return lambda: subprocess.run(args, cwd=ROOT / cwd, shell=(sys.platform == "win32" and args[0] in ("npm", "node"))).returncode


BUILD = [
    ("schema", sql_file("db/schema.sql", db=False)),
    ("data", cmd([sys.executable, "data/generate_data.py"])),
    ("indexes", sql_file("db/indexes.sql")),
    ("procedures", sql_file("db/procedures.sql")),
    ("triggers", sql_file("db/triggers.sql")),
    ("views", sql_file("db/views.sql")),
    ("demo users", cmd(["node", "seed_demo_users.js"], cwd="server")),
    ("fbt rules", cmd([sys.executable, "ml/fbt.py"])),
    ("eta model", cmd([sys.executable, "ml/train_eta.py"])),
]
TESTS = [
    ("geography check", cmd([sys.executable, "data/check_areas.py"])),
    ("test place_order", sql_test("db/tests/test_place_order.sql")),
    ("test triggers", sql_test("db/tests/test_triggers.sql")),
    ("test roles", cmd([sys.executable, "db/tests/test_roles.py"])),
    ("concurrency demo", cmd([sys.executable, "db/tests/concurrency_demo.py"])),
    ("api smoke", cmd(["node", "tests/api_smoke.js"], cwd="server")),
    ("e2e checkpoint", cmd(["node", "tests/e2e_flow.js"], cwd="server")),
]


def main():
    steps = BUILD + (TESTS if "--test" in sys.argv else [])
    summary = []
    for name, step in steps:
        print(f"\n===== {name} =====", flush=True)
        t = time.perf_counter()
        code = step()
        summary.append((name, code, time.perf_counter() - t))
        if code != 0:
            print(f"!! step '{name}' failed (exit {code}); stopping.")
            break
    print("\n===== summary =====")
    for name, code, secs in summary:
        print(f"  {'OK  ' if code == 0 else 'FAIL'} {name:<18} {secs:6.1f}s")
    sys.exit(0 if all(c == 0 for _, c, _ in summary) and len(summary) == len(steps) else 1)


if __name__ == "__main__":
    main()
