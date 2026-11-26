# Brief audit (2026-11-26)

The current database and code were compared against [PROJECT_BRIEF.md](PROJECT_BRIEF.md):
the **Build order** (A–H, the brief's 4th part) and the **Rules** (its 5th part), plus the
Setup facts where code depends on them. Each row is a place where the build differs from
the brief's wording. Status: **Fixed** = now matches the brief; **Kept** = intentional,
justified in DECISIONS; **Extra** = goes beyond the brief and does not contradict it.

| # | Brief item | Brief says | Build does | Status | Ref |
|---|---|---|---|---|---|
| 1 | B, D: owner status | owner "accepts", `'accepted'` | DB status was `confirmed`; API translated `accepted → confirmed` | **Fixed**: ENUM is now exactly `('placed','accepted','preparing','ready','picked_up','delivered','cancelled')` everywhere | D5 → D28 |
| 2 | E: roles | one test user per role, holding that role | `GRANT role TO user` failed (1227, needs ROLE_ADMIN); test applied grants directly | **Fixed**: `admin_once.sql` run by an admin; test runs in ROLES mode, 16/16 | D16 |
| 3 | Setup | ~50k orders | 100,000 orders (seed 42) | Kept | D1 |
| 4 | Setup | S0–S3 done, "do not rebuild them" | DB rebuilt from scripts for each schema change (all seeded, reproducible) | Kept: needed by B/D/F/G and by fix #1 | D4, D28 |
| 5 | Rules | don't change schema unless required | added `users`, `orders.predicted_minutes`, `restaurants.avg_prep_minutes`, `item_association`, status `ready` | Kept: each needed by B, D, F or G | D4 |
| 6 | B: state machine | not specified beyond the E2E path | strict path preparing → ready → picked_up; `ready` can't be cancelled | Kept | D6 |
| 7 | B: owner status | Accept / Preparing / Ready | also `cancelled` (Reject / Cancel buttons) | Extra | — |
| 8 | B: promos | `POST /api/promos/validate` | rules moved into a new procedure `check_promo`, also used by `place_order` | Extra | D7 |
| 9 | B: menu CRUD | CRUD | DELETE of an item that appears in past orders → 409 "mark it unavailable" | Kept | D13 |
| 10 | B: endpoints | listed set | extra `GET /api/restaurants/filters`; restaurants + recommendations are public | Extra | D14 |
| 11 | B: register | — | missing lat/lng → centre of the chosen area | Kept | D11 |
| 12 | B: queries | parameterized | `pool.query` with `?` placeholders (not `execute`) | Kept (still parameterized) | D10 |
| 13 | E: roles.sql | show grants | `SHOW GRANTS FOR <role>` removed (needs `mysql.user`); each user's own grants printed | Kept | D17 |
| 14 | E: views | 7 named views | 8: extra `v_delivery_accuracy` for `/delivery-accuracy` | Extra | D19 |
| 15 | E: promo CRUD | CRUD `/api/admin/promos` | GET, POST, `PUT /:id`, DELETE | matches (PUT chosen for update) | — |
| 16 | F: fbt | baskets from `order_item`, same-restaurant rules | table is `order_items`; apriori run **per restaurant**; rules need ≥10 baskets, lift > 1, conf ≥ 0.10, 1⇒1 only, top 5 per item | Kept | D21, D22 |
| 17 | F, S2 | — | re-running the generator empties `users` and `item_association` | Kept (rebuild_all.py reruns both) | D23 |
| 18 | G: features | `current_load` (undefined) | = other orders at the restaurant in the previous 30 min | Kept | D24 |
| 19 | G: predictions | save best model | `predicted_minutes` backfilled only for the test period; 0-minute (test) orders excluded from training | Kept | D25, D26 |
| 20 | G: service | FastAPI `/predict` | runs on port 8001 | Kept | D27 |
| 21 | D: E2E | end-to-end script | each E2E/smoke run leaves one real, completed 0-minute order | Kept (known issue 4) | D26 |
| 22 | C: build | `npm run build` compiles | builds; one 1.1 MB chunk (warning limit raised to 1500 kB) | Kept: no code-splitting, to keep the app simple | — |

All other brief items (A, the B endpoint list and the SIGNAL→400 rule, C pages and 5 s
polling, D owner and rider pages, E queries and dashboard, G models and metrics, H docs,
the "When you return" section) match as written.

## Update (later on 2026-11-26)

| # | Item | Before | Now | Status | Ref |
|---|---|---|---|---|---|
| 23 | Areas | 12 invented areas around an arbitrary city | 8 real areas (F-7, F-10, G-9, G-11, I-8, E-11, Blue Area, Saddar (Rawalpindi)), all points in lat 33.55–33.75, lng 72.95–73.15 | **Fixed** | D29 |
| 24 | Schema: 16 tables | 13 tables (separate `customers` + `users`) | 16: `users` (with role; customers merged in), `cuisine` + `restaurant_cuisine` (M:N), `menu_category` (FK from `menu_items.category_id`), `promo_redemption` (`order_id` UNIQUE, written in `place_order`). `docs/PROJECT_BRIEF.md` itself has no table list; the definitions come from the 2026-11-26 request | **Fixed** | D30 |
| 25 | Table names | — | new tables use the requested singular names; the 12 existing tables keep their plural names | Kept (renaming was not asked for) | D30 |

Row 5 (schema additions) and row 16 (`order_item` vs `order_items`) still apply.
