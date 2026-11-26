# Decisions log

Choices made where the brief was ambiguous or the existing code differed from
it. Each entry: **decision**, then **why**.

| # | Slice | Decision | Why |
|---|-------|----------|-----|
| D1 | all | The dataset has **100,000 orders**, not "~50k" as the brief says. | S2 was built and committed with 100k (seed 42). More rows make the index before/after timings clearer. Change with `python data/generate_data.py --orders 50000` if needed. |
| D2 | A | The concurrency demo already existed (commit `de3bebb`) and matches spec A. It was only re-run, with output saved to `docs/concurrency_demo_output.txt`. | Avoid rebuilding working code. Its PASS rule is stricter than the brief's (it also checks DB state). |
| D4 | B | **Schema changes:** added `users`, `orders.predicted_minutes`, `restaurants.avg_prep_minutes`, `item_association`, and the order status `ready`. Edited `schema.sql`, then rebuilt the DB from the scripts (schema → generate → procedures → triggers). All SQL tests and the concurrency demo were re-run and pass. | The brief needs logins, a saved prediction, `avg_prep_minutes` for the fallback and the ML model, an `item_association` table, and an owner "Ready" step. Generated data is seeded, so a rebuild is cheap and reproducible. |
| D5 | B | The UI and API word **"accepted" maps to the DB status `confirmed`**. The API accepts both words. | Keeps the S3 state machine and its tests. Only the label differs. |
| D6 | B | **Strict state machine:** preparing → ready → picked_up. `preparing → picked_up` is now illegal (new test X4a). `ready` can't be cancelled. | One clear path is easier to explain. Once food is ready, the restaurant has done its part. |
| D7 | B | Promo rules moved into a new procedure **`check_promo`**, called by both `place_order` and `POST /api/promos/validate`. | One copy of the rules, so the checkout preview can never disagree with the real order. place_order tests are still 16/16. |
| D8 | B | Generator: each restaurant gets a **prep-time offset** (gauss σ=3 min), and history now includes a `ready` step. `avg_prep_minutes` = average placed→ready time per restaurant (range 9–27 min). | Without it every kitchen had the same speed and `avg_prep_minutes` would be a useless ML feature. Realism checks still hold (`docs/realism_checks_output.txt`). |
| D9 | B | **Demo owner** = the most popular restaurant that is **open 24h** (Spence's Burger Co., id 38). **Demo rider** = the first available rider, moved to that restaurant's location by the seed script. | The demo and E2E must work at any time of day, and `assign_rider` picks the nearest rider, so the rider you log in as is the one who gets the job. |
| D10 | B | `pool.query` (client-side escaped placeholders) instead of `pool.execute` (server-side prepared). | Still parameterized. `execute` has known problems with `LIMIT ?` and `IN (?)` arrays in mysql2. |
| D11 | B | Register: if lat/lng are not sent, use the **centre of the area** (average of existing addresses there). | No map component in scope. Distance and fee still work. |
| D12 | B | The smoke test is a **Node script** (`server/tests/api_smoke.js`, `npm run test:smoke`) that starts the app in-process on a random port. | The brief allows either. In-process means no background server to manage, and the script can clean the DB directly. |
| D13 | B | DELETE of a menu item that appears in past orders → **409** "mark it unavailable instead". There's no soft-delete column. | `order_items` must keep pointing at real items (price-snapshot history). `is_available` already serves as an archive flag. |
| D14 | B | `GET /api/restaurants*` and `/api/recommendations` are **public**. Estimate, promos, addresses and orders need a customer login. | Browsing before logging in is normal. Anything personal needs a login. |
| D3 | B | `server/.env` did not exist, so it was generated from `db/local.cnf` by a script and a random `JWT_SECRET` was added. No value was printed. | The brief says credentials live there. Generating the file keeps both files in sync without exposing the password. |
