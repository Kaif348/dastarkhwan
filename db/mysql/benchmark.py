#!/usr/bin/env python3
"""
Index before/after benchmark -> docs/performance.md

    python db/benchmark.py            # measure BEFORE, apply db/indexes.sql, measure AFTER
    python db/benchmark.py --reset    # first drop the indexes again (back to "before"), then run

For each key query: median wall time of RUNS executions (after warm-up), and
the EXPLAIN ANALYZE plan (FORMAT=TREE) before and after the indexes.
"""
import re
import statistics
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ml"))
from db_util import ROOT, connect  # noqa: E402  (same local.cnf reader as the ML scripts)

RUNS, WARMUP = 20, 3
INDEXES_SQL = ROOT / "db" / "indexes.sql"
OUT = ROOT / "docs" / "performance.md"
NEW_INDEXES = {  # index -> table (from indexes.sql)
    "idx_orders_restaurant_placed": "orders", "idx_orders_customer_placed": "orders", "idx_orders_placed": "orders",
    "idx_orders_status_placed": "orders", "idx_riders_status": "riders",
    "idx_menu_items_restaurant_avail": "menu_items", "idx_history_order_changed": "order_status_history",
}

QUERIES = [
    ("Q1 Restaurant dashboard: one restaurant's revenue per day, last 30 days",
     "idx_orders_restaurant_placed",
     """SELECT DATE(placed_at) AS d, COUNT(*) AS orders, SUM(total) AS revenue
          FROM orders WHERE restaurant_id = 38 AND placed_at >= '2026-10-25'
         GROUP BY DATE(placed_at)"""),
    ("Q2 'My orders': a customer's 20 latest orders",
     "idx_orders_customer_placed",
     """SELECT order_id, status, total, placed_at FROM orders
         WHERE customer_id = 103 ORDER BY placed_at DESC LIMIT 20"""),
    ("Q3 Platform report: orders per hour for one week",
     "idx_orders_placed",
     """SELECT HOUR(placed_at) AS h, COUNT(*) FROM orders
         WHERE placed_at >= '2026-11-17' AND placed_at < '2026-11-24' GROUP BY HOUR(placed_at)"""),
    ("Q4 Live board: all unfinished orders, oldest first",
     "idx_orders_status_placed",
     """SELECT order_id, status, placed_at FROM orders
         WHERE status IN ('placed', 'accepted', 'preparing', 'ready', 'picked_up') ORDER BY placed_at"""),
    ("Q5 Cancelled orders in the last week (status + date range)",
     "idx_orders_status_placed",
     """SELECT COUNT(*), SUM(total) FROM orders
         WHERE status = 'cancelled' AND placed_at >= '2026-11-17'"""),
    ("Q6 Restaurant menu: available items by category",
     "idx_menu_items_restaurant_avail",
     """SELECT item_id, name, price FROM menu_items
         WHERE restaurant_id = 22 AND is_available ORDER BY category_id"""),
    ("Q7 assign_rider candidates: available riders",
     "idx_riders_status",
     """SELECT rider_id, lat, lng FROM riders WHERE status = 'available'"""),
]


def existing_indexes(cur):
    cur.execute("""SELECT DISTINCT INDEX_NAME FROM information_schema.STATISTICS
                    WHERE TABLE_SCHEMA = 'food_delivery' AND INDEX_NAME LIKE 'idx\\_%'""")
    return {r[0] for r in cur.fetchall()}


def reset(cur):
    """Return to the 'before' state (see the rollback notes in indexes.sql)."""
    have = existing_indexes(cur)
    if not have:
        return
    # FK columns need some index: re-create the plain FK indexes before dropping the composites.
    for name, table, col in [("fk_orders_restaurant", "orders", "restaurant_id"), ("fk_orders_customer", "orders", "customer_id"),
                             ("fk_history_order", "order_status_history", "order_id")]:
        cur.execute("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='food_delivery' AND INDEX_NAME=%s", (name,))
        if cur.fetchone()[0] == 0:
            cur.execute(f"CREATE INDEX {name} ON {table} ({col})")
    for idx in have & set(NEW_INDEXES):
        cur.execute(f"DROP INDEX {idx} ON {NEW_INDEXES[idx]}")
    print(f"reset: dropped {len(have & set(NEW_INDEXES))} indexes")


def apply_indexes(cur):
    text = "\n".join(l for l in INDEXES_SQL.read_text(encoding="utf-8").splitlines() if not l.lstrip().startswith("--"))
    for st in re.split(r";\s*(?:\n|$)", text):
        if st.strip():
            cur.execute(st)


def measure(cur):
    out = []
    for title, idx, sql in QUERIES:
        for _ in range(WARMUP):
            cur.execute(sql); cur.fetchall()
        times = []
        for _ in range(RUNS):
            t = time.perf_counter()
            cur.execute(sql); rows = cur.fetchall()
            times.append((time.perf_counter() - t) * 1000)
        cur.execute("EXPLAIN ANALYZE " + sql)
        plan = cur.fetchone()[0]
        cur.execute("EXPLAIN " + sql)
        cols = [d[0] for d in cur.description]
        ex = [dict(zip(cols, r)) for r in cur.fetchall()]
        out.append({"title": title, "idx": idx, "sql": " ".join(sql.split()), "ms": statistics.median(times),
                    "rows": len(rows), "plan": plan, "key": ex[0].get("key"), "type": ex[0].get("type"),
                    "examined": ex[0].get("rows")})
    return out


def main():
    conn = connect(autocommit=True)
    with conn.cursor() as cur:
        if "--reset" in sys.argv:
            reset(cur)
        if existing_indexes(cur) & set(NEW_INDEXES):
            sys.exit("indexes.sql is already applied. Run with --reset to measure 'before' again.")
        cur.execute("ANALYZE TABLE orders, riders, menu_items, order_status_history"); cur.fetchall()
        print("measuring BEFORE ...")
        before = measure(cur)
        t = time.perf_counter()
        apply_indexes(cur)
        build_s = time.perf_counter() - t
        cur.execute("ANALYZE TABLE orders, riders, menu_items, order_status_history"); cur.fetchall()
        print(f"applied indexes.sql in {build_s:.1f}s; measuring AFTER ...")
        after = measure(cur)
        cur.execute("""SELECT TABLE_NAME, INDEX_NAME, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS
                        WHERE TABLE_SCHEMA = 'food_delivery' AND TABLE_NAME = 'orders' GROUP BY TABLE_NAME, INDEX_NAME ORDER BY INDEX_NAME""")
        order_idx = cur.fetchall()
        cur.execute("SELECT COUNT(*) FROM orders"); n_orders = cur.fetchone()[0]
    conn.close()

    for b, a in zip(before, after):
        print(f"  {b['title'][:58]:<58} {b['ms']:8.2f} ms -> {a['ms']:7.2f} ms  ({b['ms'] / a['ms']:5.1f}x)  key {b['key']} -> {a['key']}")

    L = [
        "# Performance: indexes before / after",
        "",
        f"_Generated by `python db/benchmark.py` on {datetime.now():%Y-%m-%d %H:%M}. "
        f"Data: {n_orders:,} orders (MySQL 8.4, InnoDB, local machine)._",
        "",
        "## Method",
        "1. **Before**: schema with only PRIMARY KEY, UNIQUE and the indexes InnoDB creates automatically for FOREIGN KEYs.",
        f"2. Each query is run {WARMUP} times to warm the buffer pool, then **{RUNS} timed runs**. The table shows the **median** "
        "(less sensitive to one slow run than the mean).",
        "3. `EXPLAIN ANALYZE` (FORMAT=TREE) records the real plan: access type, rows read, actual time.",
        f"4. Apply `db/indexes.sql` (took {build_s:.1f}s), `ANALYZE TABLE`, and repeat steps 2–3.",
        "",
        "## Results",
        "",
        "| Query | Index added | Before (ms) | After (ms) | Speed-up | Plan before → after |",
        "|---|---|---:|---:|---:|---|",
    ]
    for b, a in zip(before, after):
        L.append(f"| {b['title']} | `{b['idx']}` | {b['ms']:.2f} | {a['ms']:.2f} | **{b['ms'] / a['ms']:.1f}×** | "
                 f"{b['type']}/{b['key'] or 'none'} (~{b['examined']} rows) → {a['type']}/{a['key'] or 'none'} (~{a['examined']} rows) |")
    L += [
        "",
        "_Plan column = EXPLAIN `type`/`key` (~estimated rows examined): `ALL` = full table scan, `ref`/`range` = index lookup._",
        "",
        "## Reading the results",
        "- **Biggest wins (Q3–Q5): queries that had NO usable index before.** Filtering on `placed_at` or `status` "
        "meant a full scan of all orders (`type ALL`). With `(placed_at)` and `(status, placed_at)` MySQL reads only "
        "the matching range: about 8× to over 100× faster. Q4 (live board) becomes a *covering* index range scan (every "
        "column it needs is in the index, so no table rows are read). A small sort remains, because `status IN (5 values)` "
        "gives 5 separate ranges, but it only sorts the few matching rows.",
        "- **Modest wins (Q1, Q2): the automatic FK index already helped.** InnoDB's index on `restaurant_id` / "
        "`customer_id` already narrowed the search to one restaurant or customer. The composite adds the second column "
        "(`placed_at`), so the date filter (Q1) or `ORDER BY placed_at DESC LIMIT 20` (Q2) is answered from the index "
        "without a filter step or sort. Smaller gain, but it grows with history: a restaurant with 10× more orders would "
        "see roughly 10× more benefit.",
        "- **No gain (Q6, Q7): small tables or unselective filters.** A restaurant has about 13 menu items, already "
        "found through the UNIQUE (restaurant_id, name) index. For riders, about 85% are `available`, so an index on "
        "`status` still returns most of the table: low **selectivity**, and a scan of 350 rows is as fast. These two "
        "indexes could be dropped, which is an honest example of when **not** to index.",
        "- **Cost of indexes:** every INSERT/UPDATE on `orders` must now update 4 more B-trees, so writes get slightly "
        "slower. Orders are read far more often (dashboards, history, live board) than written, so the trade is worth it.",
        "- InnoDB **silently dropped** the single-column FK indexes `fk_orders_restaurant` and `fk_orders_customer`, because "
        "the new composites start with those columns and can enforce the FKs. Current indexes on `orders`:",
        "",
        "| Index | Columns |", "|---|---|",
        *[f"| `{i}` | {c} |" for _, i, c in order_idx],
        "",
        "## EXPLAIN ANALYZE plans",
    ]
    for b, a in zip(before, after):
        L += ["", f"### {b['title']}", "", "```sql", b["sql"], "```", "**Before**", "```", b["plan"].strip(), "```",
              "**After**", "```", a["plan"].strip(), "```"]
    OUT.write_text("\n".join(L) + "\n", encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
