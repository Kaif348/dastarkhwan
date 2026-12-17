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
_(Current schema: **16 tables**. `customers` was merged into `users`, and `cuisine`,
`restaurant_cuisine`, `menu_category` and `promo_redemption` were added. See the D30 section at
the end and `docs/er_diagram.md`.)_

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

**What:** A Python script (PyMySQL, `seed=42`; Pakistani names, fake `0300-00000xx` phones and local street lines from `data/pakistani_names.py`; all money in whole rupees) that fills every table:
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
6. Money is computed in whole rupees (Python integers) and only formatted to `DECIMAL` at the end,
   so `total = subtotal − discount + delivery_fee` holds exactly (the check found 0 bad rows).
7. Restaurants are only chosen if open at the order's hour (overnight and 24h rules
   included), and baskets are topped up to the restaurant's `min_order`, so the
   history obeys the same rules `place_order` will enforce.
8. Recomputes the `rating_avg` cache once, at the end of the load, then runs `ANALYZE TABLE`.

**Results** (current data: real Islamabad/Rawalpindi areas and PKR prices, D32; `docs/realism_checks_output.txt`):
| Rule | Result |
|------|--------|
| R1 hours | peaks at 13:00 (9.7%) and 20:00 (12.2%); 04:00 = 0.2% |
| R2 weekend | 683 orders/day on weekends vs 500 on weekdays (+37%) |
| R3 popularity | top 10 restaurants (5%) = 40.8% of orders |
| R4 cancellations | 5.81% overall; peak 7.01% vs off-peak 4.53% |
| R5 promos | 18.3% of orders, average discount Rs 253 |
| R6 pairs | top pairs: Mutton Karahi + Garlic Naan, Daal Makhani + Plain Naan, Chicken Tikka + Garlic Naan, Chicken Biryani + Raita, Cheeseburger + Fries |
| R7 distance | 0–2 km: 25.5 min → 8+ km: 50.1 min |
| R8 ratings | on time 4.44★ → 20+ min late 2.20★ (62% are 1–2★) |
| Money (PKR) | Biryani Rs 480–600, Raita Rs 90–110, Cola Rs 110–140, Fries Rs 260–330, burgers Rs 590–890, pizza Rs 1,270–2,400, Karahi Rs 1,890–2,410; min orders Rs 300–800; fees Rs 50–272 (avg Rs 106, 0 mismatches); average order Rs 2,660 |

(The first S2 run, before the rebuild, gave the same patterns with slightly different numbers, e.g. top-10 share 45%.)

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

---

## S3 — Stored procedures, triggers, tests and the concurrency test

**What:**
- `db/procedures.sql`:
  - `fn_distance_km` and `fn_is_open` (functions)
  - `place_order` (validated, atomic order creation)
  - `assign_rider` (concurrency-safe nearest-rider assignment)
  - `refresh_restaurant_rating`
- `db/triggers.sql`, seven triggers:
  - order lifecycle state machine
  - history audit trail
  - `delivered_at` and `actual_minutes`
  - rider release and payment settlement
  - review guard and `rating_avg` cache
- Tests: `test_place_order.sql` (16/16 pass), `test_triggers.sql` (43/43 pass), and a
  two-terminal `assign_rider` test (`concurrency_assign_rider.md`).

**Why:** Business rules live **inside the database**, so every client (Node
server, admin console, a future mobile app) gets the same rules and none can
skip them. A procedure makes a multi-table write all-or-nothing. A trigger
fires on *every* UPDATE, including ad-hoc ones typed in a console.

**How — `place_order`, step by step:**
1. `DECLARE EXIT HANDLER FOR SQLEXCEPTION`: on any error, ROLLBACK, drop the temp
   table and RESIGNAL, so the caller sees the original message.
2. Cheap argument checks (cart is a non-empty JSON array, valid payment method).
3. `START TRANSACTION`. Restaurant exists, is active and is **open now**
   (`fn_is_open` handles same-day, overnight and 24h hours).
4. The address belongs to this customer.
5. `JSON_TABLE` unpacks the cart into a temp table (duplicates merged, qty 1–50).
6. A LEFT JOIN with `restaurant_id` in the ON clause finds items from another restaurant.
7. Unavailable items are rejected.
8. The subtotal is priced from the **current menu**. Prices sent by the client are never trusted.
9. Restaurant minimum order.
10. Promo row locked `FOR UPDATE`, then checks: active, not yet valid, expired, wrong
    restaurant, usage limit, promo minimum. Then compute the discount and increment `times_used`.
11. Distance, fee and ETA (same formulas as the generator). INSERT the order (a trigger
    writes the first history row), the items with price snapshot, and the payment. COMMIT.

**How — `assign_rider`:**
1. Lock the **order** row (`FOR UPDATE OF o`). Using `OF o` leaves the restaurant row unlocked.
2. Reject the call if the order already has a rider or isn't accepted/preparing/ready.
3. A cursor lists available riders nearest-first, as a non-locking read.
4. Lock one candidate at a time by PK with `FOR UPDATE SKIP LOCKED`, re-checking `status='available'`.
5. Mark the rider busy, set `orders.rider_id`, COMMIT.

**How — triggers:**
1. **BEFORE UPDATE** (can veto with SIGNAL and edit `NEW`):
   - only state-machine arrows are allowed
   - `picked_up` needs a rider
   - `delivered` stamps `delivered_at` and computes `actual_minutes = TIMESTAMPDIFF(MINUTE, placed_at, delivered_at)`
   - `cancelled` stamps `cancelled_at`
2. **AFTER UPDATE** (the row is written; touches other tables):
   - writes a history row
   - frees the rider when the order is delivered or cancelled
   - settles the payment: cash → paid, or refunded/void on cancel
3. **AFTER INSERT** orders writes the first history row (`NULL → placed`).
4. **Reviews:**
   - BEFORE INSERT allows reviews of delivered orders only
   - AFTER INSERT/UPDATE/DELETE recompute the exact `rating_avg`, so rounding error never accumulates
5. All triggers are skipped when `@loading_history = 1` (the session-scoped bulk-load bypass from S2).

**How — tests:**
- The `tst_expect(name, sql, expected_error)` helper runs each statement through
  `PREPARE/EXECUTE` inside a CONTINUE handler and records PASS/FAIL with the real message.
- `tst_check(name, condition, actual)` records state assertions.
- Fixtures are prefixed `TST` and placed ~45 km outside the city, and are removed at
  the start and end of each run.
- The "closed restaurant" fixture opens 1 h from *now* and closes 2 h from now, so the
  test passes whatever time it runs.

**Bugs met on the way:**
1. **Test harness gap.** A sanity run (deliberately wrong expectations) showed the harness
   crashing instead of reporting FAIL on `ERROR 1265 Data truncated` (bad ENUM value).
   Under strict mode that is an error, but its SQLSTATE is `01000`, the *warning* class,
   so `HANDLER FOR SQLEXCEPTION` didn't catch it. Fixed by also handling `SQLWARNING`.
   The suites still pass, which proves no successful statement emits a stray warning.
2. **Concurrency dry run.** When both test riders were busy, `assign_rider` correctly
   assigned the nearest *real* rider. The cleanup then deleted that order and left the real
   rider stuck as `busy`. Fixed the data, and every cleanup now frees riders held by
   fixture orders before deleting them.

**Examiner Q:** *Why not just `SELECT ... WHERE status='available' ORDER BY distance LIMIT 1 FOR UPDATE SKIP LOCKED`?*
**A:** InnoDB locks every row it *examines*, not just the one it returns. Sorting by a
computed distance means reading all available riders, so session A would lock all of
them. Session B's SKIP LOCKED would then skip every rider and report "no rider
available" while 290 are free. Locking candidates one at a time by primary key locks
exactly one row, and SKIP LOCKED then only skips the rider another session is assigning
at that moment. The two-terminal test shows B getting the next-nearest rider in 0.00 s.

**Examiner Q2:** *Why BEFORE UPDATE for validation but AFTER UPDATE for the history row?*
**A:** BEFORE runs before the row is written, so it can veto with SIGNAL and set values
via `NEW` (delivered_at, actual_minutes). AFTER runs only once the change is final, so a
history row is never written for an update that was rejected. Test X3 checks this: after
two illegal updates there is still exactly one history row.

### S3 addendum — one-command concurrency demo (`db/tests/concurrency_demo.py`)

**What:** Automates the two-terminal test. It opens two PyMySQL connections (two
separate MySQL sessions, with different `CONNECTION_ID()`s), runs session A in a
background thread, and prints PASS/FAIL for each scenario.

**How:**
1. Resets the fixtures by running `concurrency_cleanup.sql` and then `concurrency_setup.sql`.
   The script splits them into statements itself. `SOURCE` only exists in the mysql
   client, so it is skipped.
2. Thread A: `SET @assign_rider_sleep = 15; CALL assign_rider(o1)`. A holds its locks for 15 s.
3. One second later, session B calls `assign_rider` on o2 (scenario 1) or on o1 (scenario 2).
   Each call is timed.
4. A third "control" connection checks the database afterwards: who holds which order,
   and which riders are busy.

**Result:**
- **Scenario 1:** B got the Far rider in 0.07 s while A held the Near rider for 15.04 s.
  SKIP LOCKED worked: B never waited.
- **Scenario 2:** B was blocked for 14.17 s on A's order-row lock, then got
  `ERROR 1644: Order … already has rider …`. The Far rider was never touched.
- Cleanup left 0 riders busy.

**Examiner Q:** *Why do the two sessions need separate connections? Couldn't two threads share one?*
**A:** Locks, transactions and user variables such as `@assign_rider_sleep` belong to a
**session**, and one connection is one session. Two threads on one connection would run
their statements one after the other in the same session, inside the same transaction, so
they could never block each other and nothing would be tested. A MySQL connection also
can't be used by two threads at once.

---

## S4 — Express API (`server/`)

**What:** A REST API (Express 5, mysql2 promise pool, JWT, bcrypt, dotenv, cors) with
24 endpoints for customers, owners and riders, a seed script for 4 demo logins, and a
smoke test that calls every endpoint (68/68 pass, `docs/api_smoke_output.txt`).

**Schema additions this slice needed** (logged in DECISIONS.md D4):
- `users` table for logins (bcrypt hash + role + link to customer/restaurant/rider)
- `orders.predicted_minutes`
- `restaurants.avg_prep_minutes`
- `item_association` table
- a `ready` status between preparing and picked_up

**Why:** The API is a thin layer. All the business rules stay in the database
(`place_order`, `assign_rider`, triggers), so the server mainly authenticates,
authorises, passes parameters, and translates DB errors into HTTP responses.

**How:**
1. **Connection pool** (`src/db.js`): 10 reusable connections, because opening a
   MySQL connection per request is slow.
   - `dateStrings` returns DATETIMEs as text, with no time-zone shifting.
   - `decimalNumbers` returns DECIMAL as a number.
2. **Parameterized queries everywhere** (`?` placeholders). The driver escapes the
   values, so user input can't change the SQL (no SQL injection). Arrays expand
   for `IN (?)`.
3. **Auth:**
   - `register` creates the customer, address and user in **one transaction**.
   - Passwords are stored as **bcrypt** hashes (salted and slow on purpose).
   - `login` compares the hash and returns a **JWT** signed with `JWT_SECRET`, holding
     role and ids and valid for 8 h. Wrong email and wrong password get the same
     message, so the API doesn't reveal which emails exist.
4. **Middleware:** `authenticate` checks the `Bearer` token (401 if missing or invalid).
   `requireRole('owner')` returns 403 for other roles. Owner and rider queries are
   always scoped to the id inside the signed token, so they can't touch other
   restaurants or riders.
5. **Error mapping** (`src/errors.js`):
   - `SIGNAL SQLSTATE '45000'` → **400** with the procedure's own message
   - duplicate entry → 409
   - FK still referenced → 409
   - CHECK violation → 400
   - anything else → 500, logged on the server
6. **POST /api/orders:**
   - `CALL place_order(..., @oid)`, then `SELECT @oid` **on the same pooled connection**,
     because `@oid` is a session variable.
   - Then build the ETA features, ask the ML service, and store `predicted_minutes`.
7. **Owner status change:** the API word is the DB ENUM value itself (`accepted`,
   `preparing`, `ready`, `cancelled`), with no translation layer (D28). After updating, if the order has no rider, call `assign_rider`. "No rider available" is
   not an error: the order keeps `rider_id = NULL`, and the next status change retries.
8. **ETA service** (`src/services/eta.js`): calls `ETA_SERVICE_URL/predict` with a 1.5 s
   timeout. Any failure falls back to `avg_prep_minutes + 4 × distance_km`.
9. **Promo validation** calls the new `check_promo` procedure, which `place_order` also
   uses, so the checkout preview and the real order apply identical rules.
10. **Smoke test** starts the app in-process on a random port, checks each status code,
    and deletes everything it created.

**Examiner Q:** *Why run `CALL place_order` and `SELECT @oid` on one connection from `withConnection` instead of two `pool.query` calls?*
**A:** `@oid` is a **user variable**, and user variables belong to one session. The
pool may hand each `pool.query` a different connection, so the second call could read
another session's `@oid` (or NULL). Borrowing one connection for both statements
guarantees they run in the same session. The same applies to `assign_rider`'s `@rid`.

**Examiner Q2:** *Where is the authorisation for "owner can only see their own orders"?*
**A:** The owner's `restaurant_id` comes from the **signed JWT**, not from the request,
and every owner query has `WHERE restaurant_id = ?` with that value. Changing the URL
or body can't reach another restaurant. Asking for another restaurant's order returns
404, so the API doesn't even confirm it exists.

---

## S5 — React customer flow (`client/`)

**What:** A Vite + React 19 single-page app with Material UI, React Router and axios:
- Login and Register
- restaurant list with area, cuisine and name filters
- restaurant menu with cart, "People also ordered" and estimated delivery time
- Checkout (address, promo code, payment method)
- My Orders
- Order tracking that polls every 5 s with a status timeline, plus a review form

**Why:** It shows the database working end to end for a real user. Every screen is
backed by an API endpoint, and every rule (open hours, item availability, promo
rules, minimum order) is still enforced by the database. The UI only *displays* the
error messages the procedures raise.

**How:**
1. `vite.config.js` proxies `/api` to Express on :3000, so the browser talks to one
   origin and needs no CORS in development.
2. `api.js` is one axios instance. An interceptor adds `Authorization: Bearer <token>`
   to every request, and `errorText()` pulls the API's `{error}` message for alerts.
3. `auth.jsx` is a React **context** holding the user. The token is kept in
   localStorage, so a refresh keeps you logged in. Logout clears it.
4. `cart.jsx` is a context for the cart. It belongs to **one restaurant**, because
   `place_order` rejects foreign items, and it is saved in localStorage.
5. `ProtectedRoute` gives **role-based routing**: not logged in → /login, wrong role →
   your own home page. The API checks the role again on every call. The UI check is
   only for convenience.
6. **Menu page:**
   - the delivery estimate comes from `POST /delivery-estimate` and is re-fetched when
     the item count changes
   - recommendations come from `GET /recommendations?items=<cart ids>`
   - the Checkout button stays disabled below the restaurant's minimum order
7. **Checkout:**
   - Apply calls `/promos/validate`, the same `check_promo` procedure as the real order
   - changing the cart resets the promo, because the discount depends on the subtotal
   - Place order calls `POST /orders`, and the user goes on to tracking
8. **Tracking:** `setInterval(load, 5000)` is cleared on unmount, and polling stops once
   the order is delivered or cancelled. The timeline (MUI Stepper) shows the time of
   each step from `order_status_history`.

**Examiner Q:** *If the page hides the "Checkout" button below the minimum order, why does the database also check it?*
**A:** The browser is under the user's control. Anyone can call `POST /api/orders` with
curl or edit the JavaScript. Client-side checks are for a pleasant UI. The only checks
that *count* are the ones in `place_order`, which runs inside the database for every
client. The same reasoning applies to role-based routing (UI) versus `requireRole`
(API).

---

## S6 — Owner and rider pages + end-to-end checkpoint

**What:**
- Owner dashboard: incoming orders, polled every 5 s, with **Accept / Preparing / Ready**
  (and Reject/Cancel) buttons.
- Owner menu management: add, edit price, availability switch, delete.
- Rider jobs page: **Picked up / Delivered** buttons.
- `server/tests/e2e_flow.js`: the full story at API level. **32/32 pass** (steps 0a–0d check the checkout address list, D33), saved in
  `docs/e2e_output.txt`.
- `npm run build` compiles, and a headless-Chrome check (`client/tests/render_check.py`)
  renders all 12 page/role combinations with live data.

**Why:** It proves the *whole chain* works together: React → Express → stored
procedures and triggers → MySQL, for three different roles acting on the same order.

**How (the E2E story, and what fires at each step):**
1. **Customer** `POST /orders` → `place_order` validates and inserts.
   `trg_orders_ai` writes the history row. The API saves `predicted_minutes`.
2. **Owner** "Accept" → `PATCH status=accepted` → `UPDATE status='accepted'`.
   `trg_orders_bu` allows placed→accepted and `trg_orders_au` logs it. The API then calls
   `assign_rider`, which picks the demo rider (nearest) and marks them busy.
3. **Owner** "Preparing", then "Ready". The trigger allows only these steps, in this order.
4. **Rider** "Picked up". The trigger allows ready→picked_up, and only because a rider is assigned.
5. **Rider** "Delivered". `trg_orders_bu` stamps `delivered_at` and `actual_minutes`.
   `trg_orders_au` frees the rider and marks the cash payment paid.
6. **Customer** review. `trg_reviews_bi` checks the order was delivered, and
   `trg_reviews_ai` recomputes `rating_avg` (the check shows rating_count 361 → 362).
7. The final order shows history `placed > accepted > preparing > ready > picked_up > delivered`.

The buttons only offer the *legal* next step for each status. If someone sends an
illegal one anyway, the trigger rejects it and the page shows the message in a snackbar.

**Examiner Q:** *The owner page shows "waiting for rider" — when does the system retry?*
**A:** On accept, the API calls `assign_rider`. If it signals "No rider available", the
API catches only that message and keeps the order accepted with `rider_id = NULL`. On
the next owner status change (Preparing or Ready), the API sees `rider_id IS NULL` and
calls `assign_rider` again. A rider must exist before pickup anyway: the trigger rejects
`picked_up` without one, so an order can never leave the restaurant unassigned.

---

## S7 — Views, roles, demo queries, admin API and dashboard

### Views (`db/views.sql`)
**What:** 8 views: the 7 from the brief plus `v_delivery_accuracy`. The admin API reads
only these, and the roles grant access to them instead of the base tables.

| View | What it shows | Technique |
|------|---------------|-----------|
| `v_restaurant_menu` | every menu item with its restaurant and `is_open_now` | 2-table join, stored function in a view |
| `v_active_orders` | unfinished orders, minutes since placed, rider | 5-table join with LEFT JOIN (rider may be NULL) |
| `v_daily_sales` | per day: orders, delivered, cancelled, cancel %, revenue, AOV | GROUP BY DATE, conditional aggregates `SUM(status='delivered')` |
| `v_hourly_orders` | orders per hour + % of all | window over a group: `COUNT(*) / SUM(COUNT(*)) OVER ()` |
| `v_top_items` | units and revenue per item, ranked | `RANK() OVER (ORDER BY SUM(qty) DESC)` |
| `v_restaurant_performance` | per restaurant KPIs + **rank within its area** | `RANK() OVER (PARTITION BY area ORDER BY revenue DESC)` |
| `v_kpi_summary` | one row: revenue, orders, AOV, cancel %, avg minutes | aggregates + scalar subquery |
| `v_delivery_accuracy` | per day: actual vs formula vs model, MAE | `AVG(ABS(CAST(.. AS SIGNED) - ..))` (the S2 unsigned lesson) |

**Why:** A view is a saved query. It hides join logic, puts each business definition
(revenue, AOV, cancel rate) in **one** place, and works as a security boundary: you can
grant SELECT on a view without granting the underlying tables.

**How:** `CREATE OR REPLACE VIEW` (re-runnable). These are not materialised: MySQL
merges or evaluates them at query time, so they're always up to date.
`TRUE` comparisons such as `status = 'delivered'` evaluate to 1/0, so `SUM()` counts and
`AVG()` gives a rate.

**Examiner Q:** *What's the difference between RANK and ROW_NUMBER, and why does v_top_items use RANK?*
**A:** With ties, `RANK()` gives equal values the same rank and skips the next (1, 2, 2, 4).
`ROW_NUMBER()` always numbers 1, 2, 3, 4. In v_top_items, Margherita and Veggie Supreme
both sold 3,546 units, so both are #2. That is fair for a "top sellers" list. Q8 in
queries.sql uses `ROW_NUMBER()` because "top 3 per area" must return exactly 3 rows.

### Roles (`db/roles.sql`, `roles_assign.sql`, `tests/test_roles.py`)
**What:** `customer_role`, `owner_role`, `rider_role`, `admin_role` with minimal grants,
one test user each (`fd_customer` …), and a test showing allowed and denied queries per
role: **16/16** (`docs/roles_test_output.txt`).

**Why:** This is least privilege. If an account leaks, the damage is limited to what
that job needs.

**How:**
1. **customer:** SELECT on `v_restaurant_menu`, EXECUTE on `place_order` and
   `check_promo`, INSERT on reviews. No base tables. It can create an order **only
   through** `place_order`, because procedures run with their **definer's** rights
   (`SQL SECURITY DEFINER`). A direct `INSERT INTO orders` is denied (1142).
2. **owner:** views + menu_items, plus **column-level** grants:
   `SELECT (order_id, restaurant_id, status, rider_id), UPDATE (status) ON orders`.
   `UPDATE orders SET total = 0` is denied with 1143 (column denied).
3. **rider:** `UPDATE (lat, lng) ON riders`, `UPDATE (status) ON orders`, nothing else.
4. **admin:** SELECT on everything + write on promotions. No DELETE/DROP.
5. Role assignment needs `ROLE_ADMIN` (see DECISIONS D16). After an admin ran
   `db/admin_once.sql`, the test uses **real roles**: `SHOW GRANTS` lists
   `GRANT customer_role@% TO fd_customer@localhost`, and it passes 16/16. Without that grant, the
   test falls back to applying the identical GRANT lines to each user.

**Examiner Q:** *The owner can UPDATE orders.status. What stops them from cancelling a delivered order?*
**A:** The privilege system answers "*which columns* may you touch". The **trigger**
answers "*which values* are legal". `trg_orders_bu` runs for every UPDATE, whoever sends
it, and rejects delivered → cancelled. Privileges and triggers are two layers that
complement each other.

### Demo queries (`db/queries.sql`)
**What:** 12 queries, with output in `docs/queries_output.txt`:
- Q1: 4-table join
- Q2: GROUP BY/HAVING
- Q3: scalar subquery
- Q4: correlated subquery
- Q5: CTE
- Q6: recursive CTE (calendar)
- Q7: running revenue `SUM() OVER (ORDER BY … ROWS UNBOUNDED PRECEDING)`
- Q8: top 3 restaurants per area (`ROW_NUMBER() OVER (PARTITION BY area …)`)
- Q9: LAG day-over-day
- Q10: EXISTS/NOT EXISTS
- Q11: multiple CTEs + NTILE quartiles
- Q12: self-join (items bought together)

**Examiner Q:** *Why does Q8 need a CTE instead of `WHERE ROW_NUMBER() ... <= 3`?*
**A:** Window functions are evaluated **after** WHERE and GROUP BY (logical order:
FROM → WHERE → GROUP BY → HAVING → window → SELECT → ORDER BY), so WHERE can't see their
result. The CTE computes `rn` first, and the outer query filters `WHERE rn <= 3`.

### Admin API + dashboard
- **API endpoints**, each a thin `SELECT * FROM v_…`:
  - `/api/admin/kpis`
  - `/sales-daily?days=`
  - `/orders-hourly`
  - `/top-restaurants`
  - `/top-items`
  - `/delivery-accuracy`
  - CRUD `/promos`: a bad promo, e.g. percent > 100, is rejected by the schema's CHECK
    constraint and returned as 400, and deleting a used promo returns 409 ("deactivate instead")
- **Dashboard** (Recharts):
  - 6 KPI cards
  - revenue/day line
  - orders/hour bar
  - cancellation-rate line
  - predicted vs actual line (ML model, formula, actual)
  - top restaurants bar and top items table
  - a 14/30/90-day switch
- **Verified:** smoke test 82/82, and a headless render check found 8 chart surfaces and
  all 32 bars.

---

## S8 — "Frequently bought together" (`ml/fbt.py` → `item_association`)

**What:** Market-basket analysis with mlxtend `apriori` + `association_rules`.
- 94,193 non-cancelled baskets → 5,965 rules with lift > 1, each seen in ≥ 10 baskets.
- The top 5 per item are kept: **5,879 rules** in `item_association`
  (`docs/fbt_output.txt`).
- The API's `GET /recommendations?items=…` reads them, and the menu page shows them
  under "People also ordered".

**Why:** Suggesting a likely add-on raises the average order value. The rules come from
real co-purchase behaviour, not hand-coded pairs. The S2 realism check R6 showed the
pairs exist; this slice *learns* them back from the data.

**How:**
1. Load `(order_id, item_id, restaurant_id)` for non-cancelled orders.
2. **Per restaurant** (DECISIONS D21): `pd.crosstab(order, item) > 0` builds a True/False
   basket matrix. Then `apriori(min_support=0.01, max_len=2)` finds frequent single items
   and pairs.
3. `association_rules(metric='confidence', min_threshold=0.10)`, keeping only
   1 item ⇒ 1 item rules with `lift > 1` and **pair count ≥ 10 baskets**.
4. Guard: both items belong to the same restaurant. Then keep the top 5 per antecedent.
5. `DELETE` + `INSERT` into `item_association` in **one transaction**, so the API never
   sees a half-written table.

**The three measures (example: Mutton Karahi ⇒ Garlic Naan at Iqbal's Tandoor):**
- **support** = share of baskets containing both items = **0.17**.
- **confidence** = P(Garlic Naan | Mutton Karahi) = **0.64**: 64% of carts with a Mutton Karahi also have Garlic Naan.
- **lift** = confidence / P(Garlic Naan) = **2.03**: Garlic Naan is about twice as likely when there's a
  Mutton Karahi than in a random cart. Lift > 1 means a real association, not just a
  popular item.

**Bug met on the way:** the first run's "top" rules had 100% confidence, for example
Dumplings ⇒ Cola. That came from a tiny restaurant where the pair occurred in **one**
basket: support 0.021 with about 48 baskets. Confidence alone can't tell a pattern from
luck. Fixed by requiring ≥ 10 co-occurring baskets. The top list is now the real pairs
(Raita ⇒ Chicken Biryani, Onion Rings ⇒ Double Smash Burger, …).

**Examiner Q:** *Why do some rules show confidence 1.00, and is that suspicious?*
**A:** In this synthetic data a side such as Raita is only ever added alongside its own
main, so every basket with Raita also has Biryani: P(Biryani | Raita) = 1. The rule
in the *useful* direction (Biryani ⇒ Raita) has lower confidence, about 0.55, which is
the realistic one. With real data you would expect fewer perfect rules. The 10-basket
minimum makes sure each one is a repeated pattern, not a single order.

---

## S9 — Delivery-time model (`ml/train_eta.py`) + FastAPI service (`ml/eta_service/`)

**What:** A regression model that predicts `actual_minutes` from 7 features known at
order time: `distance_km`, `hour`, `day_of_week`, `is_weekend`, `avg_prep_minutes`,
`items_count`, `current_load`.
- The best model is saved with joblib to `ml/models/eta_model.joblib` (git-ignored, regenerated).
- It is served by FastAPI (`POST /predict`) and used by Express for the delivery
  estimate and `orders.predicted_minutes`.
- Results are in `docs/ml_results.md`.

| Model (test period, 20,298 orders) | MAE | R² |
|---|---:|---:|
| **GradientBoostingRegressor (chosen)** | **4.42 min** | **0.660** |
| LinearRegression | 4.98 | 0.604 |
| baseline: old formula 18 + 2.6·km | 7.14 | 0.268 |
| baseline: API fallback avg_prep + 4·km | 5.66 | 0.520 |

**Why:** The old estimate ignored kitchen speed, rush hour and order size, and it was
off by 7 minutes on average. The model cuts that error by **38%**. Customers get honest
ETAs, and late deliveries are what drive bad ratings (S2 rule R8).

**How:**
1. **Features in SQL.** `current_load` uses a **window function**:
   `COUNT(*) OVER (PARTITION BY restaurant_id ORDER BY placed_at RANGE BETWEEN INTERVAL 30 MINUTE PRECEDING AND CURRENT ROW) - 1`,
   which counts the other orders at the same restaurant in the previous 30 minutes.
   The API computes the identical number at order time, excluding the order itself.
   (First attempt: the CTE was named `load`, a MySQL reserved word, which gave ERROR
   1064. It was renamed `kitchen_load`.)
2. **Time-based split:** train on days before 2026-10-20 and test on the last 20% of
   days. A random split would leak the future into training and overstate accuracy.
3. Fit both models and compute **MAE** (average minutes wrong, easy to explain) and
   **R²** (share of variance explained). Then compare with the two formulas.
4. Save the lowest-MAE model with its feature list, metrics and cutoff date (one joblib "bundle").
5. Backfill `predicted_minutes` for the **test period only** (days the model never saw),
   so the admin chart "predicted vs actual" is an honest out-of-sample picture.
6. **Serving:**
   - FastAPI validates the input with Pydantic (out-of-range or missing values get 422).
   - It builds a one-row DataFrame in the training column order and returns `predicted_minutes`.
   - Express calls it with a 1.5 s timeout. If the service is down or slow, the API falls
     back to `avg_prep + 4 × km`, which was tested by stopping the service.

**Examiner Q:** *Why did gradient boosting beat linear regression?*
**A:** Linear regression gives each feature **one** slope. But `hour` affects delivery
time in a non-linear way: it peaks at lunch and dinner and is quiet at night, so
"+1 hour" has no single meaning. Boosting builds many small decision trees, each
correcting the previous ones' errors. Trees can split on `hour ∈ {12, 13, 19, 20, 21}`
and capture interactions such as "busy kitchen *and* peak hour". That's why MAE drops
from 4.98 to 4.42. The linear model is still useful for explaining: its coefficients
(`docs/ml_results.md`) show about +3 min per km.

**Examiner Q2:** *Is there any data leakage?*
**A:** The split is by time, so the model never trains on test days. One mild leak is
noted in ml_results.md: `avg_prep_minutes` was computed by the generator from the full
history, including test days. In production it would be recomputed from past orders
only, for example nightly.

---

# Reference cards: every procedure, function, trigger, view and role

One card each: **What / Why / How (steps) / Examiner Q + A**. The slice sections
above tell the story; these cards are for quick revision.

## Functions and procedures (`db/procedures.sql`)

### `fn_distance_km(lat1, lng1, lat2, lng2)` (function)
- **What:** great-circle (haversine) distance in km, rounded to 2 decimals.
- **Why:** delivery fee, ETA and nearest-rider all need distance, and one function keeps them consistent with the Python generator.
- **How:** convert degree differences to radians → `a = sin²(Δlat/2) + cos·cos·sin²(Δlng/2)` → `2·6371·asin(√a)`. Declared `DETERMINISTIC NO SQL`.
- **Q:** *Why `DETERMINISTIC NO SQL`?* **A:** It promises the same output for the same input and no table access. With binary logging on, MySQL refuses to create functions without such characteristics (unless `log_bin_trust_function_creators`), because replicas must compute identical results.

### `fn_is_open(opens, closes, t)` (function)
- **What:** is a restaurant open at time `t`?
- **Why:** hours can cross midnight (18:00–02:00) or be 24h, and a plain `BETWEEN` gets those wrong.
- **How:** if `opens = closes`, open 24h. If `opens < closes`, open when `opens ≤ t < closes`. Otherwise it crosses midnight: open when `t ≥ opens OR t < closes`.
- **Q:** *Test the 18:00–02:00 case at 01:00.* **A:** opens (18:00) > closes (02:00), so the midnight branch applies: 01:00 < 02:00 → open.

### `check_promo(code, restaurant_id, subtotal, OUT promo_id, OUT discount)`
- **What:** applies every promo rule and returns the discount, or SIGNALs the reason.
- **Why:** one copy of the rules shared by `place_order` and the checkout "Apply" button (`/api/promos/validate`).
- **How:** `SELECT … FOR UPDATE` the promo row → check found / active / not yet valid / expired / restaurant / usage limit / promo minimum, each with its own message → percent (capped by `max_discount`) or flat (≤ subtotal).
- **Q:** *Why lock with FOR UPDATE if it only reads?* **A:** Inside `place_order`'s transaction the lock is held until COMMIT, so two concurrent orders can't both pass "usage limit not reached" and both take the last use. Called on its own (autocommit), the lock lasts one statement, so it's harmless.

### `place_order(customer, restaurant, address, items_json, promo, payment, OUT order_id)`
- **What:** validates and creates an order with its items and payment, atomically.
- **Why:** all business rules live in one place inside the database, and the order is all-or-nothing.
- **How:**
  1. EXIT handler: ROLLBACK + RESIGNAL.
  2. Argument checks.
  3. START TRANSACTION.
  4. The buyer is a users row with role `customer` (an FK can't check the role; D30, test T9).
  5. Restaurant exists, is active and is open. The address belongs to the customer.
  6. `JSON_TABLE` → temp cart.
  7. Items belong to this restaurant.
  8. Items are available.
  9. Price from the current menu.
  10. Minimum order.
  11. `check_promo` + `times_used + 1`.
  12. Distance, fee, ETA.
  13. INSERT the order (trigger writes history). Read `LAST_INSERT_ID()` at once, then
      INSERT the **`promo_redemption`** row (if a promo was used), the items (price
      snapshot) and the payment.
  14. COMMIT.
- **Q:** *What happens to `times_used` if the INSERT into order_items fails after the promo was counted?* **A:** The EXIT handler runs ROLLBACK, which undoes *every* change in the transaction, including the `times_used` increment. Test T8b checks that failed calls consumed no promo uses.

### `assign_rider(order_id, OUT rider_id)`
- **What:** gives an accepted, preparing or ready order the nearest available rider, safely under concurrency.
- **Why:** two dispatchers must never give one rider two orders, or one order two riders.
- **How:**
  1. `SELECT … FOR UPDATE OF o` locks the order row only.
  2. Reject the call if the order already has a rider or is in the wrong status.
  3. A non-locking cursor lists riders nearest-first.
  4. For each candidate: `SELECT … WHERE rider_id = ? AND status = 'available' FOR UPDATE SKIP LOCKED`, and the first hit wins.
  5. Rider → busy, order → rider. COMMIT.
- **Q:** *Prove it works.* **A:** `python db/tests/concurrency_demo.py`: in scenario 1, B got the other rider in 0.07 s while A held the nearest rider for 15 s. In scenario 2, B blocked on the same order, then got ERROR 1644 "already has rider".

### `refresh_restaurant_rating(restaurant_id)`
- **What:** recomputes `rating_avg` and `rating_count` for one restaurant from its reviews.
- **Why:** the cached rating must stay exact. Incremental `(avg·n + r)/(n+1)` on a rounded avg accumulates error.
- **How:** `UPDATE restaurants SET rating_avg = (SELECT ROUND(AVG(rating),2) …), rating_count = (SELECT COUNT(*) …)`, joining reviews → orders for that restaurant.
- **Q:** *Isn't recomputing slower than incrementing?* **A:** Slightly. It reads one restaurant's reviews through the FK index, which takes milliseconds, and in return the value is always exactly right, even after edits and deletes.

## Triggers (`db/triggers.sql`)
_All skip their logic when `@loading_history = 1`, the session-only bulk-load bypass used by `generate_data.py`._

### `trg_orders_ai` (AFTER INSERT on orders)
- **What:** writes the first history row, `NULL → placed`.
- **Why:** every order has a complete audit trail, whoever inserts it.
- **How:** `INSERT INTO order_status_history VALUES (NEW.order_id, NULL, NEW.status, NEW.placed_at)`.
- **Q:** *Why AFTER and not BEFORE INSERT?* **A:** `NEW.order_id` (AUTO_INCREMENT) is only final after the row is written, and the FK from history to orders needs the order to exist.

### `trg_orders_bu` (BEFORE UPDATE on orders)
- **What:** enforces the state machine and fills in timestamps.
- **Why:** an illegal status jump (placed → delivered) must be impossible from any client.
- **How:** only when the status changes:
  1. Allow only the arrows placed→accepted|cancelled, accepted→preparing|cancelled, preparing→ready|cancelled, ready→picked_up, picked_up→delivered. Anything else: SIGNAL "Illegal status change".
  2. `picked_up` needs a rider.
  3. `delivered` sets `delivered_at` and `actual_minutes = TIMESTAMPDIFF(MINUTE, placed_at, delivered_at)`.
  4. `cancelled` sets `cancelled_at`.
- **Q:** *Why can BEFORE set `NEW.delivered_at` but AFTER cannot?* **A:** BEFORE runs before the row is stored, so assigning to `NEW` changes what gets written. In AFTER, the row is already final and `NEW` is read-only.

### `trg_orders_au` (AFTER UPDATE on orders)
- **What:** logs the change, frees the rider and settles the payment.
- **Why:** these side effects must happen exactly when a status change really succeeds.
- **How:**
  - INSERT a history row (using `delivered_at`/`cancelled_at` for the final states)
  - delivered or cancelled + rider → `riders.status = 'available'`
  - delivered → cash `pending → paid`
  - cancelled → `paid → refunded`, `pending → void`
- **Q:** *Why not do these in BEFORE UPDATE?* **A:** If BEFORE wrote history and then a later check (or the UPDATE itself) failed, the side effects would refer to a change that never happened. AFTER only runs once the row change has succeeded, and it is still inside the same transaction, so a failure rolls everything back together.

### `trg_reviews_bi` (BEFORE INSERT on reviews)
- **What:** only delivered orders can be reviewed.
- **Why:** a review of food never received is meaningless and could be abused.
- **How:** `IF (SELECT status FROM orders WHERE order_id = NEW.order_id) <> 'delivered' THEN SIGNAL …`.
- **Q:** *Could a CHECK constraint do this?* **A:** No. A CHECK can only look at the row's own columns, and this rule needs another table (`orders`). That kind of cross-table rule is exactly what triggers are for.

### `trg_reviews_ai`, `trg_reviews_au`, `trg_reviews_ad` (AFTER INSERT / UPDATE / DELETE on reviews)
- **What:** keep `restaurants.rating_avg` and `rating_count` correct.
- **Why:** every change to reviews changes the average: a new review, an edited rating, or a deleted review.
- **How:** `CALL refresh_restaurant_rating(<restaurant of NEW/OLD order>)`. The UPDATE trigger only fires the refresh when the rating actually changed.
- **Q:** *Does a cascading delete of an order fire `trg_reviews_ad`?* **A:** No. In MySQL, rows deleted by a **foreign-key cascade do not activate triggers**. This is a known limitation. Here it doesn't matter, because orders are never deleted in normal use, only test fixtures (whose restaurant is deleted too).

## Views (`db/views.sql`)

### `v_restaurant_menu`
- **What:** every item of every active restaurant, with `is_open_now`.
- **Why:** the customer role can browse without access to the base tables.
- **How:** `restaurants JOIN menu_items WHERE is_active`, plus `fn_is_open(...)`.
- **Q:** *Is `is_open_now` stored?* **A:** No. Views aren't materialised. It's computed with `CURTIME()` every time the view is queried, so it's always current.

### `v_active_orders`
- **What:** unfinished orders with restaurant, customer area, rider and minutes waiting.
- **Why:** the live board for owners, riders and admins. It hides customer contact details.
- **How:** a 5-table join, `LEFT JOIN riders` (no rider yet → NULL), `WHERE status IN (…5 active…)`, plus `TIMESTAMPDIFF(MINUTE, placed_at, NOW())`.
- **Q:** *Why LEFT JOIN riders but INNER JOIN restaurants?* **A:** Every order has a restaurant, but an active order may have no rider yet. An INNER JOIN would silently drop those orders, and they are the ones needing attention.

### `v_daily_sales`
- **What:** per day: orders, delivered, cancelled, cancel %, revenue, AOV.
- **Why:** used by the revenue chart and the cancellation-rate chart.
- **How:** `GROUP BY DATE(placed_at)`, with `SUM(status = 'delivered')` (booleans add up as 1/0) and `SUM(IF(status = 'delivered', total, 0))`.
- **Q:** *Why `AVG(IF(status = 'delivered', total, NULL))` for AOV?* **A:** AVG ignores NULLs, so cancelled orders are left out of the average instead of being counted as 0.

### `v_hourly_orders`
- **What:** orders per hour of day and the % of all orders.
- **Why:** peak planning, and the orders/hour bar chart.
- **How:** `GROUP BY HOUR(placed_at)` with `COUNT(*) / SUM(COUNT(*)) OVER ()`.
- **Q:** *How can a window function sit on top of GROUP BY?* **A:** Windows are evaluated after grouping, so `SUM(COUNT(*)) OVER ()` adds up the per-hour counts across all groups, giving the grand total for the percentage.

### `v_top_items`
- **What:** units and revenue per item (delivered orders) with `RANK()`.
- **Why:** the top-items table and menu decisions.
- **How:** `order_items JOIN orders(delivered) JOIN menu_items JOIN restaurants`, `GROUP BY` item, then `RANK() OVER (ORDER BY SUM(quantity) DESC)`.
- **Q:** *RANK vs DENSE_RANK?* **A:** With a tie for 2nd, RANK goes 1, 2, 2, **4** and DENSE_RANK goes 1, 2, 2, **3**. RANK matches the "Olympic" convention: two items share 2nd place, so nobody is 3rd.

### `v_restaurant_performance`
- **What:** per restaurant: orders, revenue, cancel %, average delivery minutes, rating, and **rank within its area**.
- **Why:** the top-restaurants chart, and fair comparisons inside a neighbourhood.
- **How:** `restaurants LEFT JOIN orders`, `GROUP BY` restaurant, `RANK() OVER (PARTITION BY area ORDER BY revenue DESC)`.
- **Q:** *Why LEFT JOIN orders?* **A:** A new restaurant with no orders should still appear, with 0 revenue, and not vanish from the report.

### `v_kpi_summary`
- **What:** one row: revenue, orders, delivered, AOV, cancellation %, average delivery minutes, active restaurants, customers.
- **Why:** the KPI cards. Every definition lives in one place (DECISIONS D15).
- **How:** conditional aggregates over `orders`, plus a scalar subquery for the active restaurant count.
- **Q:** *Why is `avg_delivery_minutes` just `AVG(actual_minutes)`?* **A:** `actual_minutes` is NULL for undelivered orders, and AVG skips NULLs, so this is automatically the average over delivered orders.

### `v_delivery_accuracy`
- **What:** per day: average actual vs formula vs ML model, and MAE for each.
- **Why:** the "predicted vs actual" chart, which shows the model beating the formula (MAE 4.4 vs 7.1).
- **How:** delivered orders, `GROUP BY` day, `AVG(ABS(CAST(actual AS SIGNED) - CAST(predicted AS SIGNED)))`.
- **Q:** *Why the CASTs?* **A:** Both columns are UNSIGNED, and unsigned − unsigned can't go negative in MySQL (ERROR 1690, met in S2). Casting both to SIGNED makes the difference valid before ABS.

## Roles (`db/roles.sql`)

### `customer_role`
- **What:** SELECT `v_restaurant_menu`; EXECUTE `place_order`, `check_promo`; INSERT `reviews`.
- **Why:** customers act only through the validated paths.
- **How:** procedures run with DEFINER rights, so EXECUTE alone is enough to create an order, while `INSERT INTO orders` is denied (test: 1142).
- **Q:** *If the customer can't INSERT into orders, how does place_order insert?* **A:** Stored procedures default to `SQL SECURITY DEFINER`, so they run with the privileges of their creator (`fooddb_app`), not the caller. The caller only needs EXECUTE. This is how procedures enforce business rules as a security boundary.

### `owner_role`
- **What:** live orders and daily sales views, menu_items read and write, column-level `SELECT(order_id, restaurant_id, status, rider_id)` + `UPDATE(status)` on orders, EXECUTE `assign_rider`.
- **Why:** owners run their kitchen but can't change money columns or read customer or payment data.
- **How:** column privileges: `UPDATE orders SET total = 0` gives 1143 (column denied), and `SELECT * FROM payments` gives 1142.
- **Q:** *What does column-level privilege add over table-level?* **A:** It lets the owner change `status` without being able to rewrite `total` or `discount` on the same row. A table-level UPDATE couldn't make that distinction.

### `rider_role`
- **What:** `v_active_orders`, `UPDATE(status)` on orders, `UPDATE(lat, lng)` on riders (plus SELECT on the key columns used in WHERE).
- **Why:** riders only move deliveries along and report their position.
- **How:** reading the menu gives 1142, and changing their own `status` column gives 1143.
- **Q:** *The test `UPDATE riders SET lat = lat` was denied. Why, if UPDATE(lat) is granted?* **A:** The right-hand `lat` *reads* the column, and reading needs SELECT(lat), which the role doesn't have. Writing a constant (`SET lat = 31.52`) is allowed. It's a good illustration that UPDATE and SELECT are separate privileges.

### `admin_role`
- **What:** SELECT on everything; INSERT, UPDATE, DELETE on promotions.
- **Why:** reporting plus promo management, without the power to destroy data or change the schema.
- **How:** `DELETE FROM orders` and `DROP TABLE` both give 1142.
- **Q:** *Why not give the admin ALL PRIVILEGES?* **A:** Least privilege. A day-to-day admin account that can DROP tables turns a stolen password or a typo into a disaster. Schema changes belong to a separate DBA account used rarely.

---

## S10 — Documentation and performance

**What:**
- `docs/performance.md`: 7 key queries, EXPLAIN ANALYZE + median of 20 runs, before and
  after `indexes.sql`. Generated by `python db/benchmark.py`.
- `docs/normalization.md`: 1NF → 3NF and the intentional snapshots.
- `docs/er_diagram.md`: Mermaid ER diagram.
- These reference cards, and the README.

**Performance headline:**

| Query | Before | After | Speed-up |
|---|---|---|---|
| Live board (Q4) | 31.1 ms | 0.23 ms | ~134× |
| Cancelled last week (Q5) | 25.2 ms | 0.57 ms | ~44× |
| Orders per hour (Q3) | 23.8 ms | 1.99 ms | ~12× |
| Restaurant dashboard (Q1) | 0.62 ms | 0.45 ms | 1.4× (the FK index already helped) |
| Riders (Q7), menu (Q6) | | | 0.9× and 0.6×, i.e. no gain (small or unselective) |

_These are the medians of the latest saved run ([benchmark_output.txt](benchmark_output.txt)). Timings vary a little between runs._

**Examiner Q:** *Why didn't the index on `riders.status` help?*
**A:** **Selectivity.** About 85% of riders are `available`, so the index points to
almost every row. MySQL then follows about 300 index entries back to the table, which is
no cheaper than scanning 350 rows directly (the last run was even slightly slower, 0.9×). Indexes pay off when
a filter keeps a *small fraction* of a *large* table: `status IN (active…)` keeps about 5 of
100,000 orders, which gives the 134× gain.

**Examiner Q2:** *Composite index `(restaurant_id, placed_at)`: would `(placed_at, restaurant_id)` work as well?*
**A:** No. A B-tree index is sorted by its first column, then the second. With
`restaurant_id` first, all of restaurant 38's rows sit together *and* are sorted by date,
so `restaurant_id = 38 AND placed_at >= …` is one contiguous range. With `placed_at`
first, the last 30 days of *all* restaurants form the range, and MySQL must filter out
every other restaurant inside it. The rule: **equality columns first, then the range
column**.

---

## Change 2026-11-26: status `confirmed` renamed to `accepted` (D28)

**What:** `orders.status`, `order_status_history.old_status` and `new_status` are now exactly
`ENUM('placed','accepted','preparing','ready','picked_up','delivered','cancelled')`.
`confirmed` is gone from the schema, triggers, `assign_rider`, views, the API, React, the
generator, the tests and the docs.

**Why:** the brief calls the owner's first step "accepts" / `'accepted'`. Before, the API
translated `accepted` → `confirmed` (old D5). That was one extra mapping to explain, and a
place where the UI, API and DB could disagree. Now the same word is used end to end.

**How:**
1. `schema.sql`: the three ENUM columns get the new value list (same order, so the
   lifecycle still reads left to right).
2. `triggers.sql`: the transition rules read `placed → accepted | cancelled` and
   `accepted → preparing | cancelled`. `procedures.sql`: `assign_rider` accepts
   `accepted / preparing / ready` orders.
3. API `owner.js`: the status word is validated against a list and passed straight to
   `UPDATE`, so the mapping table is deleted. `'confirmed'` now gets HTTP 400.
4. React: the labels, timeline and owner buttons use `accepted`. Generator: history rows use `accepted`.
5. Rebuilt from an empty schema (`rebuild_all.py --test`), because changing an ENUM's
   values is a schema change. Two new guard tests: **X7** (DB: `SET status='confirmed'` →
   `[1265] Data truncated`) and a smoke test (API: `{status:'confirmed'}` → 400).

**Examiner Q:** *On a live system with data, how would you rename an ENUM value without a rebuild?*
**A:** In three steps, so no row is ever invalid: (1) `ALTER TABLE ... MODIFY status
ENUM('placed','confirmed','accepted',...)`, adding the new value next to the old one;
(2) `UPDATE orders SET status='accepted' WHERE status='confirmed'` (same for the history
columns; with the transition trigger dropped or bypassed for the migration, because
`confirmed → accepted` is not a legal business transition); (3) `MODIFY` again without
`'confirmed'`. Removing a value that rows still use would fail in strict mode
(1265 Data truncated), which is the same error the X7 test checks.

---

## Change 2026-11-26: real Islamabad / Rawalpindi areas (D29)

**What:** the 8 delivery areas are now real localities: **F-7, F-10, G-9, G-11, I-8, E-11,
Blue Area** (Islamabad) and **Saddar (Rawalpindi)**. Each has an approximate real centre in
`data/areas.json`. Every restaurant, address and rider is a point near its area's centre,
inside lat 33.55–33.75, lng 72.95–73.15.

**Why:** distances, delivery fees, ETAs and the "nearest rider" logic should run on a
believable map. Saddar is ~10 km south of the Islamabad sectors, which makes distance
matter (R7: 0–2 km = 25.5 min, 8+ km = 50.2 min).

**How:**
1. **One source of truth:** `data/areas.json` (names, centres, bounding box). The generator
   reads it, and so does the API (`server/src/areas.js`).
2. **Generator:** `point_in(area)` = centre + Gaussian noise (σ ≈ 0.65 km), then clamped
   to the box, so a rare outlier can never leave the city.
3. **Regenerated with seed 42**, not patched with UPDATE, because each order's
   `distance_km`, fee, estimate and `actual_minutes` were computed from the coordinates.
4. **API:** `/restaurants/filters` returns the fixed list of 8; an unknown `area` gets 400;
   register uses the real centre when no lat/lng is given; register and
   `PATCH /rider/location` reject points outside the box (400).
5. **React:** the Area dropdowns (restaurant list, register) already read `/filters`, so
   they show the new names with no code change.
6. **Proof:** `data/check_areas.py`: 0 points outside the box; max distance from an area
   centre 3.09 km (average 0.83 km). Smoke tests cover the new 400s (87/87).

**Examiner Q:** *Why not just UPDATE the coordinates to the new areas?*
**A:** Because coordinates are not the only facts that depend on location. `distance_km`,
`delivery_fee`, `estimated_minutes` and `actual_minutes` were all derived from the old
positions when each order was generated. An UPDATE would move the restaurants but leave
100,000 orders claiming distances and delivery times that no longer match the map, and the
ETA model would then learn from inconsistent data. The generator is seeded, so
regenerating is cheap and reproducible, and keeps every derived number consistent.

---

## Change 2026-11-26: 16 tables (D30): one `users` table, cuisine M:N, menu_category, promo_redemption

**What:** the schema now has the brief's 16 tables:
- **`users`** now also holds customers (role `customer`). The `customers` table is gone.
  `orders.customer_id` and `addresses.customer_id` reference `users(user_id)`.
- **`cuisine`** (lookup) + **`restaurant_cuisine`** (M:N, composite PK
  `(restaurant_id, cuisine_id)`, `is_primary`). This replaces `restaurants.cuisine`.
  Example: Iqbal's Tandoor (restaurant 22) = South Asian (primary) + BBQ.
- **`menu_category`** (lookup: main/side/drink/dessert with label and sort order).
  `menu_items.category_id` is an FK to it and replaces the old ENUM.
- **`promo_redemption`** (`order_id` UNIQUE), written by `place_order` in the order's
  transaction. It replaces `orders.promo_id`.

**Why:** each one fixes a normalization smell (`docs/normalization.md`):
- A cuisine *list* in one column is a repeating group (1NF). As an M:N table, "all BBQ places"
  is a plain join or EXISTS.
- A category ENUM hides a label and an order. As a lookup table they are data, and renaming
  "Sides" is one UPDATE.
- A promo use is an event of its own. UNIQUE `order_id` makes "at most one promo per order"
  a constraint, not a convention.
- One `users` row per person: email is unique across all roles, and the name is stored once.

**How:**
1. `schema.sql`: 16 CREATE TABLEs in FK order. `menu_category` gets its 4 fixed rows in the
   schema (it's reference data, not generated data). The old `customers` is still in the
   DROP list, so an old database upgrades cleanly.
2. Generator: customers are `users` rows with `password_hash` NULL (no login). The second
   cuisine is decided by the name suffix ("Shawarma Spot" → Middle Eastern), with **no random
   numbers**, so the seed-42 data stayed byte-for-byte the same (same 5,854 rules, same MAE 4.46).
3. `place_order`: new step "buyer must be a customer" and the `promo_redemption` INSERT.
   `check_promo` unchanged.
4. Views: a helper view `v_restaurant_cuisines` flattens the M:N into "South Asian, BBQ"
   (GROUP_CONCAT, primary first). `v_restaurant_menu` and `v_top_items` join `menu_category`.
   `v_active_orders` joins `users`.
5. API: `?cuisine=` is an EXISTS over `restaurant_cuisine` (it finds a restaurant by its second
   cuisine too). `/filters` lists `cuisine` rows. `GET /api/menu-categories` feeds the
   owner's dropdown. Owner CRUD maps the category name to `category_id`. Order detail reads
   the promo code via `promo_redemption`. The token's `customer_id` = the user's own `user_id`.
6. React: the restaurant cards show all cuisines. Menu headings come from `menu_category.label`.
   The owner's category dropdown loads from the API.
7. Tests: place_order **19/19** (new T1g redemption written, T8c no redemption on failure,
   T9 non-customer refused). Smoke **93/93** (secondary-cuisine filter, category lookup,
   unknown category → 400). Realism checks: `times_used` = number of redemptions, and
   discount > 0 ⇔ a redemption exists (both 0 bad rows).

**Two bugs met on the way (good viva stories):**
- The generator deactivated a few restaurants by **tuple position** (`r[9] = False`).
  Removing the `cuisine` column shifted `is_active` to position 8, so the code overwrote
  `created_at` and MySQL refused it (ERROR 1292, datetime '0'). Fixed with a named constant
  `R_IS_ACTIVE`. Lesson: positional data breaks silently when columns move.
- A smoke test had `WHERE o.customer_id = (SELECT customer_id FROM users WHERE email = …)`.
  After the merge, `users` has no `customer_id`, but **MySQL raised no error**: inside the
  subquery the name resolved to the *outer* `o.customer_id`. The condition became
  `o.customer_id = o.customer_id`, always true, and the test reviewed a stranger's order
  (404). Fixed to `SELECT user_id`. Lesson: always qualify columns in subqueries.

**Examiner Q:** *With one `users` table, what stops an owner's user_id being stored as an order's customer?*
**A:** Not the foreign key. `orders.customer_id → users(user_id)` only proves that the user
*exists*, not that it is a customer. A CHECK can't look at another table either. So the
rule is enforced where orders are created: `place_order` step 1b SIGNALs
'Customer not found' unless `role = 'customer'` (test T9). Because customer_role can only
create orders through that procedure (no INSERT on `orders`), there is no other path. The
old two-table design got this guarantee from the FK for free. That is the trade-off
recorded in DECISIONS D30.

**Examiner Q2:** *Why keep `promotions.times_used` if you can COUNT the redemptions?*
**A:** It's a counter cache for the usage-limit check under concurrency. `check_promo` locks
the one promo row `FOR UPDATE` and compares `times_used < usage_limit`. That's cheap, and
the lock serializes two customers racing for the last use. `place_order` inserts the
redemption and increments the counter in the same transaction, so they can't drift. The
realism check proves it: `bad_times_used = 0`.

---

## Change 2026-11-26: Pakistani names and mobile numbers (D31)

**What:** customers, riders and restaurants now have Pakistani names (Rabia Akhtar, Waleed
Aslam, Hussain's Tandoor). Every phone number is a mobile in the format `03XX-XXXXXXX`
(e.g. `0332-8444066`).

**Why:** the data is set in Islamabad/Rawalpindi (D29). US names and `+1-555` numbers
didn't fit, and the examiner sees these names in every screen and query output.

**How:**
1. `data/pakistani_names.py`: short lists of common male first names, female first names
   and surnames, plus real network prefixes (Jazz 030x/032x, Zong 031x, Ufone 033x,
   Telenor 034x). `mobile()` = prefix + 7 random digits. Faker's `en_PK` wasn't used: it
   has only male names, many rare or not Pakistani, and no phone format.
2. **Same seed, same orders.** Names are drawn from a *second* `random.Random("42-people")`.
   The main `random.Random(42)` makes exactly the same draws as before, so every order,
   basket, timing and coordinate is identical (still 5,854 rules, MAE 4.46). Only the
   labels changed.
3. Restaurant names are "<surname>'s <suffix>", re-drawn if already used, so 200 distinct names.
4. **Enforced in the database:** `CHECK (REGEXP_LIKE(phone, '^03[0-9]{2}-[0-9]{7}$'))` on
   `riders.phone` and on `users.phone` (`phone IS NULL OR …`, because staff accounts have
   none). Tests X8/X9: a `+1-555` number and a number without the dash both fail with error 3819.
5. **API:** register rejects other formats (400) and normalises `03214567890` to `0321-4567890`
   before the INSERT, so the CHECK never surprises a user. Smoke tests 96/96.

**Examiner Q:** *Why validate the phone in both the API and the database?*
**A:** They do different jobs. The **CHECK** is the guarantee: no path into the table (a
script, an admin's UPDATE, a future endpoint) can store a bad number. The **API check**
is for the user: it gives a clear message ("Phone must be a Pakistani mobile number like
0321-4567890") and can *fix* harmless differences, like a missing dash, before saving.
Without the API check, the user would get a generic 400 from the CHECK. Without the CHECK,
the rule would hold only for data that came through this one endpoint.

**Examiner Q2:** *The numbers look real. Is that a privacy problem?*
**A:** They are random, not copied from anywhere, and the system never calls or texts them.
But unlike the US 555 range, Pakistan has no reserved fictional range, so a random number
*can* belong to someone. The README says so. For a public demo, a safer choice would be a
clearly fake block (e.g. all `0300-00000xx`, as the test fixtures use).

---

## Change 2026-11-26: Pakistan localisation, PKR and Asia/Karachi time (D32)

**What:**
1. **Money is whole Pakistani rupees.** Chicken Biryani costs about Rs 480–610, Raita Rs 90–110, a soft
   drink Rs 110–140, burgers Rs 590–890, fries Rs 260–330, pizza Rs 1,270–2,400 and Mutton Karahi
   Rs 1,890–2,410. Minimum orders are Rs 300–800. Flat promos are Rs 100–300 (`FLASH100`, `SAVE200`,
   `FEAST300`), percent promos 10–25 %. The delivery fee is **Rs 50 + Rs 15 per km**. The average order is
   about Rs 2,660 and total revenue is Rs 250.9 million.
2. The UI shows every amount as **"Rs 1,250"** (one helper, `money()` in `client/src/api.js`). Charts use
   "Rs 12k" axes, and dates are day-first ("24 Nov 2026, 13:05").
3. **Phones:** every generated person has a number from the fake block `0300-0000000…99`.
4. **Addresses** are local style: "House 12, Street 4, G-9/2", "Office 7, Plaza 15, Jinnah Avenue,
   Blue Area", "House 45, Bank Road, Saddar, Rawalpindi".
5. **Clock:** Pakistan Standard Time everywhere.

**How (step by step):**
1. **Generator:** base prices are in rupees. Each restaurant multiplies them by a random 0.90–1.15 and
   rounds to the nearest Rs 10. `money(rupees)` writes `'1250.00'`.
2. **Fee formula in two places, same answer:** `place_order` does `ROUND(50 + 15 * v_km)`. The
   generator computes the same thing with integers on the *stored* distance (hundredths of a km):
   `(5000 + 15·km_100 + 50) // 100`. Why so careful? MySQL's `ROUND` rounds halves **up**
   (51.5 → 52, 52.5 → 53). Python's `round` rounds halves to **even** (52.5 → 52). The first rebuild
   found 4,241 orders whose fee disagreed by Rs 1, and the realism check `bad_fees` caught it. Now it is 0.
3. **Database rule:** CHECKs `price = ROUND(price)` and so on. `DECIMAL(10,2)` was kept: it
   already fits (max Rs 99,999,999.99; the largest order is about Rs 24,000), and changing the type would
   touch every procedure and view for no gain. Percent discounts are rounded to whole rupees in `check_promo`.
4. **API:** owner prices and admin promo amounts must be whole numbers (readable 400 before the
   CHECK fires). SIGNAL messages print rupees: "Subtotal Rs 300 is below the restaurant minimum of Rs 1,000".
5. **Time zone:** the MySQL server's default was **UTC**, so `NOW()` in `place_order`, the
   triggers and "open now" was 5 hours behind Islamabad. A lunch order at 13:00 was stored as 08:00. Fix in
   `server/src/db.js`: `pool.on('connection', c => c.query("SET time_zone = '+05:00'"))` and
   `process.env.TZ = 'Asia/Karachi'`. A smoke test checks that the session offset is 300 minutes and that a new order's
   `placed_at` is the Karachi wall-clock time.

**Examiner Q:** *Why `'+05:00'` and not `'Asia/Karachi'`?*
**A:** A named zone needs MySQL's time-zone tables (`mysql.time_zone_name`), which only an
administrator can load. Our app user has no such rights, by design. Pakistan has had no daylight
saving time since 2009, so `+05:00` is exactly Asia/Karachi all year. If Pakistan ever brought DST
back, an admin would load the tables and we would change one string.

**Examiner Q2:** *Why not store money as INT rupees?*
**A:** Either works. `DECIMAL` is the standard type for money (exact, unlike `FLOAT`). Keeping
`DECIMAL(10,2)` meant no change to every procedure variable, view and API column. The *whole rupee*
rule is a business rule, so it is a CHECK, which is easy to drop if paisa were ever needed.

**Examiner Q3:** *Why are all phone numbers 0300-00000xx?*
**A:** Pakistan has no reserved fictional range, so random `03XX` numbers could belong to real people.
Zeros are obviously fake but still pass the format CHECK. Phones aren't UNIQUE, so 100 numbers shared by
8,350 people is fine for synthetic data.

## Change 2026-11-27: checkout "Deliver to" empty after re-login (D33)

**What:** a stale login (expired 8 h token, or one from before a rebuild) made every API call
return 401, but the app still looked logged in, so Checkout showed an empty address list.
Now any 401 on a logged-in request clears the saved login and opens
`/login?expired=1&next=/checkout` ("Your session has expired"); after logging in the user is
back on Checkout. Checkout also shows address-load errors and a "no saved address" warning.
The demo seed guarantees the demo customer a default address.

**How it was debugged:** compare the network responses. A fresh login, logout → login and
owner → customer all returned the G-11 address (200). Only a stale token gave
`401 Invalid or expired token`, and Checkout swallowed it.

**Examiner Q:** *Why log the user out on a 401 instead of retrying?*
**A:** a 401 means the token itself is invalid or expired, and retrying with the same token can't
succeed. The only fix is a new login. Clearing it keeps the UI truthful. `/auth/*` calls are
excluded so a wrong password still shows its own message.

**Examiner Q:** *Can `next=` be abused to send users to another site?*
**A:** no. Login only follows `next` if it is a path on this site: it must start with `/` but not
`//` (a browser reads `//evil.com` as another site).

## Change 2026-11-27: price layout and the MUI 9 layout bug (D34)

**What:** one money formatter, `formatRs(1760)` → "Rs 1,760", and one component, `<PriceRow>`,
that puts the label on the left and the amount right-aligned on the same line (CSS flex,
`justify-content: space-between`). Every price list (menu, cart, checkout, tracking, rider card)
uses it. Money table columns are right-aligned.

**Why it was broken:** MUI 9 removed "system props". `<Stack justifyContent="space-between">`
compiled without error, but the prop was ignored, so "Subtotal" and "Rs 1,760" ended up side by
side ("SubtotalRs 1,760"). Layout props now go in `sx={{ justifyContent: ... }}`. The same
release moved TextField's `InputProps` etc. to `slotProps`.

**Examiner Q:** *How do you know every page is right, not just the one you looked at?*
**A:** `render_check.py` renders all 14 page/role combinations in headless Chrome. It fails if any
label touches an amount without a space, and `--screenshots` saves a PNG of each page
(`docs/screenshots/`), which were checked by eye.

## Change 2026-11-27: app name Dastarkhwan (D35)

The app is now **Dastarkhwan**, "Food delivery, served smart". A dastarkhwan is the cloth spread
for a shared meal in Pakistani homes. The name is defined once in `client/src/brand.js`. The
database is still `food_delivery`, because renaming it would change every script and grant for
no functional gain.

## Change 2026-11-27: frontend redesign (D36)

**What:** a new look for every page, UI only. Colours, fonts and component defaults live in
one file, `client/src/theme.js` (terracotta primary, saffron accent, cream background, green
for success, Poppins + Inter). Shared pieces are in `client/src/components/`: `PriceRow`
(label left, "Rs 1,760" right), `StatusTimeline` (icon timeline), `RestaurantCover`
(a food photo since D37; it was a gradient with an emoji), and `ui.jsx` (page header, empty state,
skeletons, rating, quantity stepper, status chip).

**What did not change:** the database, the business rules and the existing API routes. The one
server addition is `POST /api/addresses` (checkout's inline "add address"). It is additive and
uses the same validation as registration, and it is covered by 6 smoke checks (110/110).

**Examiner Q:** *The menu shows descriptions, but there is no description column. Where do they come from?*
**A:** from the browser. `src/itemInfo.js` maps keywords in the dish name ("biryani", "karahi",
"naan") to a short line, with a fallback per category. The schema was deliberately left alone.

**Examiner Q:** *How did you check the layout on phones?*
**A:** `render_check.py --screenshots` also saves 390 × 844 screenshots using Chrome's device
emulation (`client/tests/mobile_shot.mjs`). A plain small window does not work: desktop Chrome
widens it to about 500 px and only crops the image. The checks found a real bug: grid columns
`1fr` cannot shrink below their content, so they became `minmax(0, 1fr)`.

## Change 2026-12-18: same frontend as the PostgreSQL version (D37)

**What:** the MySQL version now uses the frontend of the `postgres` branch, with real food photos
instead of gradients and emoji. The server, the database and the models did not change.

**Examiner Q:** *The database has no image column. How does each dish get its photo?*
**A:** In the browser. `client/src/photos.js` looks for keywords in the dish name ("biryani", "garlic
naan"), and the first match wins. A restaurant's cover comes from its name or cuisine plus its id,
so it always gets the same photo. `FoodPhoto` shows a letter tile if a file can't be loaded.

**Examiner Q:** *How can one frontend work with two databases?*
**A:** It only talks to the REST API. Both servers offer the same routes and return the same fields,
so the client cannot tell which database is behind them.
