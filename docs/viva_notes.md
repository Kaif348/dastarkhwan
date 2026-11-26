# Viva Notes

Each slice: **what** was built, **why**, **how** (step by step), and one likely
examiner question with an answer.

---

## S0 — Project skeleton and secrets handling

**What:** The folder layout (`db/`, `data/`, `server/`, `client/`, `ml/`,
`docs/`), a `.gitignore`, `server/.env.example`, `db/local.cnf`, a README stub,
and a git repository.

**Why:** Each part of the project has its own folder, so SQL, data generation,
server and ML code stay apart. Passwords must never reach git history: once a
secret is committed, it stays in history even if the file is deleted later.

**How:**
1. Created the folders. Empty ones hold a `.gitkeep` because git does not track empty folders.
2. Wrote `.gitignore` *before* the first commit, so `server/.env`, `db/local.cnf`,
   `node_modules/`, `__pycache__/` and `ml/models/*.joblib` can never be added by accident.
3. Wrote `server/.env.example`, a committed template with placeholder values.
   Anyone cloning the repo copies it to `.env` and fills in real values.
4. Wrote `db/local.cnf`, a MySQL option file read with
   `mysql --defaults-extra-file=db/local.cnf`. The password stays off the command
   line, where it would show up in shell history and the process list.
5. Ran `git init` and checked with `git check-ignore -v` that `local.cnf` is ignored
   and `.env.example` is not.

**Examiner Q:** *Why not just put the password in the connection command, e.g. `mysql -pSecret`?*
**A:** A password typed on the command line ends up in shell history and can be
seen by other users through the process list (MySQL itself warns about this). An
option file that git ignores keeps the password in one local file. Scripts and
the server read it from there, and the repo only holds a placeholder template.

---

## S1 — Schema (`db/schema.sql`) and deferred indexes (`db/indexes.sql`)

**What:** 11 InnoDB tables in utf8mb4: `customers`, `addresses`, `restaurants`,
`menu_items`, `riders`, `promotions`, `orders`, `order_items`,
`order_status_history`, `payments`, `reviews`. Also a separate `indexes.sql` with
performance indexes that is **not** applied yet.

**Why:**
- **InnoDB** gives transactions, row-level locking and enforced foreign keys.
  All three are needed later: `place_order` must be all-or-nothing, and
  `assign_rider` relies on row locks.
- **utf8mb4** stores every Unicode character, including emoji in review comments.
  MySQL's old `utf8` stores only 3 bytes per character and cannot.
- **Indexes kept apart** so that `performance.md` can show real before/after
  timings of the same queries on the same data.

**How:**
1. The file starts with `CREATE DATABASE IF NOT EXISTS ... utf8mb4` and `USE`.
2. **DROP child-first** (reviews → payments → history → order_items → orders →
   promotions → menu_items → riders → addresses → restaurants → customers).
   A parent is never dropped while a child still points at it, so the script
   re-runs without turning off `FOREIGN_KEY_CHECKS`.
3. **CREATE parent-first**, the reverse order, so every FK target already exists.
4. Integrity rules live in the schema, not only in the app:
   - `CHECK` constraints for price > 0, quantity > 0, rating 1–5, percent ≤ 100,
     `valid_to > valid_from`, `discount ≤ subtotal`
   - `UNIQUE` on email, promo code, one payment per order and one review per order
   - `ENUM` for statuses
5. **Money:** `DECIMAL(10,2)`, never FLOAT, which cannot represent 0.10 exactly.
   **Times:** `DATETIME`, which has no 2038 limit and no time-zone conversion.
6. **Snapshot columns:** `order_items.unit_price`, `orders.subtotal/total`. A
   later menu price change must not rewrite past bills, so these are recorded
   facts, not redundant data.
7. **No duplicate facts:** `reviews` stores only `order_id`. The customer and
   restaurant are found through the order, so they can never disagree with it (3NF).
8. **One planned derived value:** `restaurants.rating_avg/rating_count` is a
   denormalised cache, kept correct by a trigger (S3), because the rating is
   read on every restaurant listing.
9. Ran `schema.sql` twice to prove it is re-runnable.

**Examiner Q:** *You said the "before" state has no indexes, but `SHOW CREATE TABLE orders` shows `KEY fk_orders_customer`. Why?*
**A:** InnoDB requires an index on every foreign-key column, so checking a child
row's parent (and the reverse, on delete) doesn't scan the whole table. If none
exists, it creates one automatically. The "before" baseline therefore means
PK + UNIQUE + FK indexes only. `indexes.sql` adds composite indexes such as
`(restaurant_id, placed_at)`, which serve an equality filter plus a date range
in one range scan. Once that composite exists, InnoDB silently drops the
single-column FK index, because the composite's leftmost column can enforce the FK.

---

## S2 — Seeded data generator (`data/generate_data.py`) and realism checks

**What:** A Python script (PyMySQL + Faker, `seed=42`) that fills every table:
8,000 customers, 12,016 addresses, 200 restaurants, 2,577 menu items, 350 riders,
26 promotions, 100,000 orders, 276,606 order items, 485,622 status-history rows,
100,000 payments and 34,221 reviews. `data/realism_checks.sql` proves each
realism rule with a query.

**Why:** Performance testing and ML need realistic *patterns*, not uniform random
noise. An index looks useless on 50 rows, and a model can't learn "late delivery
means bad rating" if the data has no such link. A fixed seed makes every rebuild
identical, so before/after timings compare the same data.

**How:**
1. Reads credentials from `db/local.cnf` with `RawConfigParser`, the same file the
   CLI uses (Raw, so a `%` in the password is not treated as a placeholder).
2. `SET @loading_history = 1` on the same connection, before any insert. The S3
   triggers check this session variable and skip their checks and automatic
   history writes, because the generator supplies its own historical timestamps.
3. TRUNCATEs all tables, so the script can be re-run. FK checks are off **only**
   for the TRUNCATE (MySQL won't truncate a referenced table otherwise) and back
   on before the first INSERT, so every loaded row is FK-checked.
4. Builds everything in memory, then inserts in FK order (parents first) in
   batches of 5,000 with `executemany` (multi-row INSERTs), all inside one
   transaction.
5. Realism rules built into the generation:
   - **R1:** an hour-of-day weight curve
   - **R2:** weekend ×1.4 and Friday ×1.15, plus a 25% growth trend
   - **R3:** Zipf popularity, `1/rank^0.85`
   - **R4:** cancellation 4.5%, rising to 7% at peak hours
   - **R5:** 22% of customers try a promo, used only if valid, applicable and under its limit
   - **R6:** every main has a usual side and drink
   - **R7:** delivery time = prep (+6 min at peak) + 3 min/km of travel + noise + rare long delays
   - **R8:** rating falls 0.08 stars per minute of lateness
6. Money is computed in integer cents and only formatted to `DECIMAL` at the end,
   so `total = subtotal − discount + delivery_fee` holds exactly (the check found 0 bad rows).
7. Restaurants are only chosen if open at the order's hour (overnight and 24h rules
   included), and baskets are topped up to the restaurant's `min_order`, so the
   history obeys the same rules `place_order` will enforce.
8. Recomputes the `rating_avg` cache once, at the end of the load, then runs `ANALYZE TABLE`.

**Results:**
| Rule | Result |
|------|--------|
| R1 hours | peaks at 13:00 (9.8%) and 20:00 (12.0%); 04:00 = 0.2% |
| R2 weekend | 686 orders/day on weekends vs 503 on weekdays (+36%) |
| R3 popularity | top 10 restaurants (5%) = 45.0% of orders |
| R4 cancellations | 5.75% overall; peak 6.87% vs off-peak 4.56% |
| R5 promos | 20.6% of orders, average discount 2.71 |
| R6 pairs | top pairs: Kebab Platter + Plain Naan, Burger + Fries, Biryani + Raita |
| R7 distance | 0–2 km: 26.5 min → 8+ km: 49.4 min |
| R8 ratings | on time 4.47★ → 20+ min late 2.20★ (61% are 1–2★) |

Note: the formula estimate (`18 + 2.6 × km`) runs about 6 minutes optimistic. That
is deliberate and realistic, and the ML slice can show a model doing better than
the formula.

**Bug met on the way:** `actual_minutes - estimated_minutes` raised
`ERROR 1690 BIGINT UNSIGNED value is out of range`. Both columns are UNSIGNED, so
MySQL does unsigned arithmetic, and an early delivery (negative difference) can't
be stored. Casting one side was not enough, because the result stays unsigned if
*either* operand is unsigned. Fixed with `CAST(... AS SIGNED)` on both sides.

**Examiner Q:** *Why load history with the triggers bypassed? Isn't that cheating integrity?*
**A:** The triggers stamp `NOW()` and write history rows themselves. Replaying six
months of history through them would give every order today's timestamps and
duplicate the history rows the generator already wrote with the real times. The
bypass is scoped tightly:
- it is a **session** variable, so it affects only the loader's own connection,
  while every other session still has full trigger enforcement
- it is reset to NULL afterwards
- PK, FK, UNIQUE and CHECK constraints are never bypassed

The realism and integrity queries then confirm the loaded data is consistent.
