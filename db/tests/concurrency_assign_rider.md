# Two-terminal concurrency test: `assign_rider`

**Goal:** show that two sessions assigning riders at the same moment never
give one rider two orders, and never give one order two riders. Show too
that `SKIP LOCKED` means the second session doesn't have to wait.

`assign_rider` has a test hook: in a session where `@assign_rider_sleep = N`,
the procedure holds its locks for N seconds before `COMMIT`. That gives you
time to start the second terminal while the first one is still in the middle
of its transaction.

## 0. Set up (once, in any terminal, from the project root)

```
cd c:\Users\kaifu\Projects\food-delivery
mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/concurrency_setup.sql
```
The output shows 3 orders, all `confirmed` with no rider, and 2 riders, both
`available`. The lower rider id is **TST Rider Near** (0 km from the
restaurant) and the higher one is **TST Rider Far** (~0.3 km).

Now open **two** terminals (VS Code: Terminal → Split Terminal). In **both**, run:
```
cd c:\Users\kaifu\Projects\food-delivery
mysql --defaults-extra-file=db/local.cnf food_delivery
```
and then, in **both**, find the test orders:
```sql
SET @o1 = (SELECT MIN(o.order_id) FROM orders o JOIN customers c ON c.customer_id = o.customer_id
            WHERE c.email = 'cc.customer@tests.invalid');
SET @o2 = @o1 + 1;
SELECT @o1, @o2;
```

---

## Scenario 1: two different orders at the same time (SKIP LOCKED)

| Step | Terminal A | Terminal B |
|------|------------|------------|
| 1 | `SET @assign_rider_sleep = 15;` | |
| 2 | `CALL assign_rider(@o1, @r);` → **hangs** (holding locks) | |
| 3 | | *(within 15 s)* `CALL assign_rider(@o2, @r);` |
| 4 | | returns **immediately** (`0.00 sec`) → `SELECT @r;` = **Far** rider |
| 5 | returns after ~15 s → `SELECT @r;` = **Near** rider | |

**What happened:**
1. A locked order `@o1`, then locked the Near rider by primary key, then fell asleep holding both locks.
2. B locked order `@o2`, a different row, so there was no conflict there.
3. B's cursor listed Near first. Its `SELECT ... FOR UPDATE SKIP LOCKED` found the
   Near row locked by A, skipped it with no wait, and took Far.
4. One rider was assigned to each order, with no waiting and no double assignment.

**Optional proof that A really holds the lock.** While A is sleeping, run in B
(replace 353 with the Near rider's id from the setup output):
```sql
SELECT * FROM riders WHERE rider_id = 353 FOR UPDATE NOWAIT;
-- ERROR 3572: Statement aborted because lock(s) could not be acquired immediately and NOWAIT is set.
```

---

## Scenario 2: the SAME order from both terminals (row lock on the order)

Reset first (any terminal, outside mysql, or with `SOURCE` inside mysql):
```
mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/concurrency_setup.sql
```
Re-run the `SET @o1 ...` lines in both terminals, since the order ids changed.

| Step | Terminal A | Terminal B |
|------|------------|------------|
| 1 | `SET @assign_rider_sleep = 15;` | |
| 2 | `CALL assign_rider(@o1, @r);` → **hangs** | |
| 3 | | *(within 15 s)* `CALL assign_rider(@o1, @r);` → **also hangs** |
| 4 | returns after ~15 s, `SELECT @r;` = Near rider | |
| 5 | | right after A: `ERROR 1644 (45000): Order … already has rider …` |

**What happened:**
1. A's first step is `SELECT ... FROM orders ... FOR UPDATE OF o`, which locks the order row.
2. B's identical statement must **wait**, because it's the same row. The elapsed
   time the mysql client prints for B shows it was blocked.
3. A commits, which releases the lock. B's locking read then sees the
   **latest committed** row, where `rider_id` is already set, so B raises the error.
4. B did nothing, and the second rider was never touched.

Check:
```sql
SELECT order_id, rider_id FROM orders WHERE order_id = @o1;              -- one rider
SELECT rider_id, full_name, status FROM riders WHERE full_name LIKE 'TST Rider%';
-- Near = busy, Far = available
```

---

## Why it works (for the viva)

| Design choice | What would go wrong without it |
|---------------|--------------------------------|
| `FOR UPDATE OF o` on the order row | Two sessions both see `rider_id IS NULL` and both assign: one order, two riders. |
| `OF o` only (not the restaurant row) | Every order from the same restaurant would queue behind each other. |
| Lock riders **one at a time by PK** | `WHERE status='available' ORDER BY distance FOR UPDATE` locks every row it scans, which is all free riders. The parallel call would then skip them all and wrongly report "No rider available". |
| `SKIP LOCKED` | B would wait 15 s for A's rider, only to find it busy. |
| Re-check `status = 'available'` in the locking read | A locking read sees the latest committed version, so a rider taken a moment ago is never reused. |

## Cleanup (always run at the end)

Exit both mysql sessions (`exit`), then:
```
mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/concurrency_cleanup.sql
```
Cleanup first frees any rider still held by a fixture order, including a real
rider if you assigned a third order after both test riders were busy. Then it
deletes the fixtures.
