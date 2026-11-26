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
