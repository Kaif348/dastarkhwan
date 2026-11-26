Run fully autonomously until the whole project is done. I am away for several hours and cannot answer questions. Do NOT ask me anything and do NOT wait for confirmation. When something is ambiguous, pick the simplest choice consistent with this brief, record it in docs/DECISIONS.md, and continue. Do not pause between slices.

## Setup facts (already done, do not redo)
- Windows 11, PowerShell. Node 26, Python 3.13 (use `python -m pip`), Git, MySQL 8.4 service MySQL84.
- DB `food_delivery`, user `fooddb_app`, credentials in db/local.cnf and server/.env (git-ignored; never print them). Never use root.
- Run SQL files with: cmd /c "mysql --defaults-extra-file=db\local.cnf food_delivery < path\file.sql"
- S0–S3 are DONE and committed (schema, indexes.sql written but NOT applied, data generator loaded ~50k orders, procedures, triggers, tests). Do not rebuild them; only fix bugs if a later slice needs it.

## First
1. Save this entire message as docs/PROJECT_BRIEF.md. Re-read it at the start of every slice.
2. Create docs/PROGRESS.md and update it after every slice: done / in progress / remaining / known issues / how to run.

## Build order (priority order; finish and commit each before the next)
A. db/tests/concurrency_demo.py: reads db/local.cnf, runs concurrency_cleanup + setup, opens TWO connections. Scenario 1: thread A sets @assign_rider_sleep=15 and assigns order o1; after 1 s session B assigns o2; print rider + time for each; PASS if riders differ and B took <2 s. Scenario 2: same order in both; PASS if B gets ERROR 1644. Cleanup. Run it, save output to docs/concurrency_demo_output.txt.

B. S4 Express API in server/ (Express, mysql2 promise pool, JWT, bcrypt, dotenv, cors). Parameterized queries only. Map MySQL SIGNAL errors (SQLSTATE 45000) to HTTP 400 with the message.
 Auth: POST /api/auth/register, POST /api/auth/login, GET /api/me. Role middleware.
 Customer: GET /api/restaurants (area, cuisine, search filters), GET /api/restaurants/:id (with menu), POST /api/orders (CALL place_order; then save predicted_minutes), GET /api/orders/mine, GET /api/orders/:id (with status history), POST /api/orders/:id/review, POST /api/delivery-estimate, GET /api/recommendations?items=1,2,3, POST /api/promos/validate, GET /api/addresses (customer's own).
 Owner: GET /api/owner/orders, PATCH /api/owner/orders/:id/status (CALL assign_rider when 'accepted'; if no rider is free, keep 'accepted' with rider_id NULL and retry assign on the next status change), CRUD /api/owner/menu-items.
 Rider: GET /api/rider/jobs, PATCH /api/rider/orders/:id/status (picked_up, delivered), PATCH /api/rider/location.
 delivery-estimate: call the ML service at ETA_SERVICE_URL; on any failure fall back to restaurant.avg_prep_minutes + 4 * distance_km.
 recommendations: SQL on item_association by confidence, excluding cart items; return [] if empty.
 Seed 4 demo logins (customer, owner of a popular restaurant, rider, admin) with password Demo@123 via a script server/seed_demo_users.js; list them in README.
 Test every endpoint with a script (server/tests/api_smoke.ps1 or a Node script) and save the output.

C. S5 React customer flow in client/ (Vite, React Router, Material UI, axios). Login/Register; Restaurant list with filters; Restaurant menu with cart, "People also ordered" box, estimated delivery time; Checkout (address, promo code, payment method); My Orders; Order tracking polling every 5 s with a status timeline. Role-based routing. Clean, simple design.

D. S6 Owner and rider pages: owner dashboard (incoming orders with Accept / Preparing / Ready buttons, menu management); rider jobs (Picked up / Delivered buttons).
 CHECKPOINT: write and run an end-to-end script (API level) that does: customer logs in → places order → owner accepts (rider assigned) → preparing → ready → rider picked_up → delivered → customer reviews. Must pass before continuing. Also run `npm run build` in client to prove it compiles.

E. S7: db/views.sql: v_restaurant_menu, v_active_orders, v_daily_sales, v_hourly_orders, v_top_items, v_restaurant_performance (RANK() per area), v_kpi_summary (revenue, order count, AOV, cancellation rate, avg delivery minutes). db/roles.sql: customer_role, owner_role, rider_role, admin_role with minimal GRANTs + one test user per role + a test script showing an allowed and a denied query per role. db/queries.sql: 10+ demo queries (3+ table joins, GROUP BY/HAVING, subqueries, CTEs, window functions incl. running revenue and top 3 restaurants per area, EXISTS). Admin API endpoints (/api/admin/kpis, /sales-daily, /orders-hourly, /top-restaurants, /top-items, /delivery-accuracy, CRUD /api/admin/promos) reading the views. Admin dashboard page with Recharts (KPI cards, revenue/day line, orders/hour bar, top restaurants, cancellation rate, predicted vs actual) + promo management page.

F. S8: ml/fbt.py: baskets from order_item, mlxtend apriori + association_rules (small min_support), keep same-restaurant rules, write top rules to item_association. Run it, report rule count and top 10 rules.

G. S9: ml/train_eta.py: features distance_km, hour, day_of_week, is_weekend, avg_prep_minutes, items_count, current_load; target actual_minutes; time-based split; LinearRegression vs GradientBoostingRegressor; report MAE and R2; save best with joblib to ml/models/. ml/eta_service/ FastAPI POST /predict. Express integration as in B. Save results to docs/ml_results.md.

H. S10 docs: performance.md (run key queries with EXPLAIN ANALYZE + timings, apply indexes.sql, rerun, before/after table); normalization.md (1NF→3NF reasoning, unit_price snapshot explained as intentional); ER diagram as docs/er_diagram.md in Mermaid (I will export a PNG later); viva_notes.md complete for every procedure, trigger, view and role (what / why / how step by step / one examiner question + answer); README (synthetic-data statement, setup and run steps for DB, data, server, client, ML service, demo logins, how to run tests and the concurrency demo).

## Rules
- After each slice: run it, fix failures, update PROGRESS.md and viva_notes.md, then git commit with a clear message. Never leave the repo broken.
- If a slice fails after 3 honest fix attempts, log it in PROGRESS.md under "Known issues" with the real error, and move on to the next slice.
- Keep code simple and commented (I must explain it in a viva). No clever tricks. Do not change the stack or schema unless required; log any change in DECISIONS.md.
- Do not start long-running servers and leave them blocking; start them in the background only for tests, then stop them.
- At the very end, write in PROGRESS.md a "When you return" section: exact commands to start everything (DB check, ML service, server, client), demo logins, and a 5-minute demo script.
