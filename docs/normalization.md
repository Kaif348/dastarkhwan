# Normalization: from one big table to 3NF

## Starting point: one flat "order sheet"

Imagine recording every order line in one spreadsheet:

_(Amounts in whole Pakistani rupees: Mutton Karahi Rs 2,120, two Garlic Naan at Rs 90, WELCOME10 = 10% of Rs 2,300 = Rs 230.)_

| order_id | placed_at | customer_name | customer_email | customer_phone | address | restaurant_name | restaurant_area | cuisines | opens_at | item_name | item_category | item_price | qty | rider_name | promo_code | discount | status | rating |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 501 | 2026-11-20 19:04 | Mehwish Gillani | mehwish@… | 0300-0000090 | House 716, Street 26, G-11/2 | Iqbal's Tandoor | Blue Area | South Asian, BBQ | 00:00 | Mutton Karahi | Mains | 2120 | 1 | Imran Mirza | WELCOME10 | 230 | delivered | 5 |
| 501 | 2026-11-20 19:04 | Mehwish Gillani | mehwish@… | 0300-0000090 | House 716, Street 26, G-11/2 | Iqbal's Tandoor | Blue Area | South Asian, BBQ | 00:00 | Garlic Naan | Sides | 90 | 2 | Imran Mirza | WELCOME10 | 230 | delivered | 5 |

This works, but it has three kinds of **anomalies**:
- **Update anomaly:** a customer changes their phone number, and it must be changed on
  every row they ever ordered. Miss one and the data contradicts itself.
- **Insert anomaly:** a new restaurant with its menu can't be stored until somebody orders from it.
- **Delete anomaly:** deleting the only order of a dish loses the dish and its price.

## 1NF: atomic values, no repeating groups, a key

- Every cell holds **one** value. The order's items are separate rows, not a
  comma-separated list such as "2×Mutton Karahi, 2×Garlic Naan".
- `cuisines = "South Asian, BBQ"` is a **repeating group** in one cell: you can't filter
  "all BBQ places" without string matching. It becomes one row per (restaurant, cuisine)
  pair, which is the **`restaurant_cuisine`** table (below).
- The address is split into `line1`, `area`, `lat`, `lng` so that it can be searched and
  used for distances.
- Each row is identified by a key: here **(order_id, item_name)**.

The table is now 1NF but still full of repetition.

## 2NF: no partial dependency on part of a composite key

With key (order_id, item_name), many columns depend on **only part** of the key:
- `placed_at, customer_*, address, restaurant_*, rider, promo, status, rating` depend on `order_id` alone.
- `item_price` depends on the item alone.

Each group moves to its own table:
- `orders(order_id, …)`: one row per order
- `order_items(order_id, item_id, quantity, unit_price)`: key (order_id, item_id), and `quantity` depends on the **whole** key
- `menu_items(item_id, restaurant_id, name, category_id, price)`
- `restaurant_cuisine(restaurant_id, cuisine_id, is_primary)`: key (restaurant_id, cuisine_id).
  A restaurant serves many cuisines, and a cuisine is served by many restaurants. That's an
  **M:N relationship**, so it needs its own table with a composite primary key.

## 3NF: no transitive dependency (non-key → non-key)

Inside `orders`, several columns still depend on another non-key column instead of the key:
- `order_id → customer_id → customer_name, email, phone`, so these go to **`users`**
  (one row per person, with a `role`; a customer is a users row with role `customer`, D30)
- `order_id → restaurant_id → restaurant_name, area, opens_at…`, so these go to **`restaurants`**
- `order_id → rider_id → rider_name, phone`, so these go to **`riders`**
- `order_id → promo_code → discount rule, validity, usage_limit`, so these go to **`promotions`**.
  *Which* promo an order used is its own fact: **`promo_redemption(order_id UNIQUE, promo_id,
  redeemed_at)`**. UNIQUE order_id = at most one promo per order. Orders without a promo
  have no row, instead of a NULL `promo_id` column.
- `item_id → category → label ("Mains"), display order`, so the category becomes the lookup
  table **`menu_category`** and `menu_items` keeps only `category_id`. Renaming "Sides" is then
  one UPDATE, not thousands.
- `cuisine name` repeats across restaurants, so it goes to the lookup table **`cuisine`**,
  referenced from `restaurant_cuisine`.
- A customer has several addresses: **`addresses(customer_id, …)`**. The order keeps `address_id`.
- One rating per order: **`reviews(order_id UNIQUE, rating, comment)`**. Customer and
  restaurant are deliberately *not* copied into `reviews`. They are reached through
  `order_id`, so they can never disagree with the order.
- Each status change is a fact of its own (who, when): **`order_status_history`**.
- Payment details: **`payments(order_id UNIQUE, method, status, paid_at)`**.

Every non-key column in every table now depends on **the key, the whole key, and
nothing but the key**. The result is the **16 tables** in `db/schema.sql`: users, addresses,
restaurants, cuisine, restaurant_cuisine, menu_category, menu_items, riders, promotions,
promo_redemption, orders, order_items, order_status_history, payments, reviews, and
item_association (ML rules).

## Deliberate, controlled exceptions (and why they are not anomalies)

| Column | Looks redundant because… | Why it is intentional |
|---|---|---|
| `order_items.unit_price` | the price is also in `menu_items.price` | **Historical snapshot.** `menu_items.price` is today's price. `unit_price` is the price *at the moment of the order*. If the owner raises the Mutton Karahi to Rs 2,300, last month's bill must still say Rs 2,120. They are **two different facts**, so this isn't duplication. |
| `orders.subtotal / discount / delivery_fee / total` | could be recomputed from `order_items` | Same reason: the amount actually charged is a legal and financial record. It must not change if a promo or fee formula changes later. Integrity check: `realism_checks.sql` verifies `total = subtotal − discount + fee` and `subtotal = Σ qty × unit_price` (0 bad rows). |
| `orders.distance_km`, `estimated_minutes` | derivable from coordinates | Snapshot of what was calculated and promised at order time. Addresses can be edited later. |
| `restaurants.rating_avg / rating_count` | derivable from `reviews` | **Performance cache.** It is shown on every restaurant listing, and computing `AVG()` over thousands of reviews per request is wasteful. It's kept exact by the review triggers, which recompute the average on insert, update and delete, so it can't drift. |
| `restaurants.avg_prep_minutes` | derivable from history | A summary statistic refreshed in batch (generator / nightly), used by the ETA fallback and the ML feature. |
| `promotions.times_used` | = `COUNT(*)` of its `promo_redemption` rows | **Counter cache** for the usage-limit check. `place_order` locks the promo row (`FOR UPDATE`), checks `times_used < usage_limit`, then inserts the redemption and increments the counter in the same transaction. That's one locked row instead of counting thousands of redemptions per order. `realism_checks.sql` verifies they agree (`bad_times_used = 0`). |
| `orders.discount` | could be looked up from the promo | Money snapshot (see above). The promo's *identity* lives only in `promo_redemption`; the *amount* charged lives only in `orders`. `realism_checks.sql` checks they agree: discount > 0 exactly when a redemption exists (`bad_discounts = 0`). |
| `restaurant_cuisine.is_primary` | one per restaurant cannot be a CHECK | Not redundant, but a cross-row rule ("exactly one primary") that a CHECK can't express. The generator guarantees it, and a check query confirms 0 violations. |

The rule of thumb applied: **store each fact once. Store a "copy" only when it's
really a different fact (a point-in-time snapshot), or when it's a cache that the
database itself keeps correct.**

## BCNF note

Every determinant in the schema is a candidate key. For example, in
`menu_items(item_id, restaurant_id, name, …)`, both `item_id` and
`(restaurant_id, name)` are keys (the latter is enforced by UNIQUE). In
`promo_redemption`, both `redemption_id` and `order_id` are keys. In `cuisine` and
`menu_category`, `name` is a key next to the id. So the core tables also meet **BCNF**.

## One `users` table vs separate `customers` + `users` (D30)

Before D30 there were two tables: `customers` (the person who orders) and `users` (a login
linked to a customer, restaurant or rider). Both designs are normalized. The difference is
**where the role rule lives**:
- **Separate tables:** the FK `orders.customer_id → customers` itself guarantees "only a
  customer can order". But a person's name and email were split from their login.
- **One `users` table (the brief's design, now used):** one row per person, so email is
  stored once and unique across all roles. The FK `orders.customer_id → users` can't check
  the role, so `place_order` does (`SIGNAL 'Customer not found'`, test T9).
