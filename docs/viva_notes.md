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
2. Reject the call if the order already has a rider or isn't confirmed/preparing.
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
7. **Owner status change:** `accepted` (UI word) = `confirmed` (DB status). After
   updating, if the order has no rider, call `assign_rider`. "No rider available" is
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
- `server/tests/e2e_flow.js`: the full story at API level. **26/26 pass**, saved in
  `docs/e2e_output.txt`.
- `npm run build` compiles, and a headless-Chrome check (`client/tests/render_check.py`)
  renders all 12 page/role combinations with live data.

**Why:** It proves the *whole chain* works together: React → Express → stored
procedures and triggers → MySQL, for three different roles acting on the same order.

**How (the E2E story, and what fires at each step):**
1. **Customer** `POST /orders` → `place_order` validates and inserts.
   `trg_orders_ai` writes the history row. The API saves `predicted_minutes`.
2. **Owner** "Accept" → `PATCH status=accepted` → `UPDATE status='confirmed'`.
   `trg_orders_bu` allows placed→confirmed and `trg_orders_au` logs it. The API then calls
   `assign_rider`, which picks the demo rider (nearest) and marks them busy.
3. **Owner** "Preparing", then "Ready". The trigger allows only these steps, in this order.
4. **Rider** "Picked up". The trigger allows ready→picked_up, and only because a rider is assigned.
5. **Rider** "Delivered". `trg_orders_bu` stamps `delivered_at` and `actual_minutes`.
   `trg_orders_au` frees the rider and marks the cash payment paid.
6. **Customer** review. `trg_reviews_bi` checks the order was delivered, and
   `trg_reviews_ai` recomputes `rating_avg` (the check shows rating_count 361 → 362).
7. The final order shows history `placed > confirmed > preparing > ready > picked_up > delivered`.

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
5. Role assignment needs `ROLE_ADMIN` (see DECISIONS D16). The test falls back to
   applying the identical GRANT lines to each user.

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
- **Verified:** smoke test 81/81, and a headless render check found 8 chart surfaces and
  all 32 bars.

---

## S8 — "Frequently bought together" (`ml/fbt.py` → `item_association`)

**What:** Market-basket analysis with mlxtend `apriori` + `association_rules`.
- 94,055 non-cancelled baskets → 6,125 rules with lift > 1, each seen in ≥ 10 baskets.
- The top 5 per item are kept: **6,025 rules** in `item_association`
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

**The three measures (example: Cheeseburger ⇒ Fries at Spence's Burger Co.):**
- **support** = share of baskets containing both items.
- **confidence** = P(Fries | Cheeseburger) = **0.65**: 65% of carts with a Cheeseburger also have Fries.
- **lift** = confidence / P(Fries) = **1.53**: Fries are 53% more likely when there's a
  Cheeseburger than in a random cart. Lift > 1 means a real association, not just a
  popular item.

**Bug met on the way:** the first run's "top" rules had 100% confidence, for example
Dumplings ⇒ Cola. That came from a tiny restaurant where the pair occurred in **one**
basket: support 0.021 with about 48 baskets. Confidence alone can't tell a pattern from
luck. Fixed by requiring ≥ 10 co-occurring baskets. The top list is now the real pairs
(Raita ⇒ Chicken Biryani, Onion Rings ⇒ Double Smash Burger, …).

---

## S9 — Delivery-time model (`ml/train_eta.py`) + FastAPI service (`ml/eta_service/`)

**What:** A regression model that predicts `actual_minutes` from 7 features known at
order time: `distance_km`, `hour`, `day_of_week`, `is_weekend`, `avg_prep_minutes`,
`items_count`, `current_load`.
- The best model is saved with joblib to `ml/models/eta_model.joblib` (git-ignored, regenerated).
- It is served by FastAPI (`POST /predict`) and used by Express for the delivery
  estimate and `orders.predicted_minutes`.
- Results are in `docs/ml_results.md`.

| Model (test period, 20,241 orders) | MAE | R² |
|---|---:|---:|
| **GradientBoostingRegressor (chosen)** | **4.40 min** | **0.676** |
| LinearRegression | 5.00 | 0.619 |
| baseline: old formula 18 + 2.6·km | 8.01 | 0.153 |
| baseline: API fallback avg_prep + 4·km | 5.58 | 0.542 |

**Why:** The old estimate ignored kitchen speed, rush hour and order size, and it was
off by 8 minutes on average. The model cuts that error by **45%**. Customers get honest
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
from 5.00 to 4.40. The linear model is still useful for explaining: its coefficients
(`docs/ml_results.md`) show about +3 min per km.

**Examiner Q2:** *Is there any data leakage?*
**A:** The split is by time, so the model never trains on test days. One mild leak is
noted in ml_results.md: `avg_prep_minutes` was computed by the generator from the full
history, including test days. In production it would be recomputed from past orders
only, for example nightly.

**Examiner Q:** *Why do some rules show confidence 1.00, and is that suspicious?*
**A:** In this synthetic data a side such as Raita is only ever added alongside its own
main, so every basket with Raita also has Biryani: P(Biryani | Raita) = 1. The rule
in the *useful* direction (Biryani ⇒ Raita) has lower confidence, about 0.55, which is
the realistic one. With real data you would expect fewer perfect rules. The 10-basket
minimum makes sure each one is a repeated pattern, not a single order.
