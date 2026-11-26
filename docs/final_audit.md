# Final audit against the project brief (2026-11-26)

Every requirement in [PROJECT_BRIEF.md](PROJECT_BRIEF.md) is checked against the current code and
data after the final rebuild (`python rebuild_all.py --test`, seed 42, all steps OK).

**Status:**
- **DONE**: implemented as written and evidenced.
- **CHANGED**: implemented differently, with the reason (and the DECISIONS entry).
- **MISSING**: not implemented.

**Result: 0 MISSING.** Earlier rounds of this audit are in [brief_audit.md](brief_audit.md).

## Setup facts

| # | Requirement | Status | Evidence / reason |
|---|---|---|---|
| S1 | Windows 11, PowerShell, Node, Python 3.13, MySQL 8.4 service MySQL84 | DONE | all scripts run on this stack |
| S2 | DB `food_delivery`, user `fooddb_app`, credentials only in git-ignored `db/local.cnf` / `server/.env`, never printed; never root | DONE | both files git-ignored; no script uses root. Role assignment needed one admin step (`db/admin_once.sql`, run by you), D16 |
| S3 | Run SQL with `mysql --defaults-extra-file=db\local.cnf` | DONE | `rebuild_all.py`, README, PROGRESS all use it |
| S4 | S0–S3 done; "do not rebuild them" | CHANGED | the DB is rebuilt from the committed scripts after every schema change (16 tables D30, status rename D28, PKR CHECKs D32). Everything is seeded and reproducible (D4, D28) |
| S5 | ~50k orders | CHANGED | 100,001 orders (100k generated + 1 per E2E run), so index timings are clearer (D1) |

## First

| # | Requirement | Status | Evidence |
|---|---|---|---|
| F1 | Save the brief as `docs/PROJECT_BRIEF.md` | DONE | file present, unchanged |
| F2 | `docs/PROGRESS.md`: done / in progress / remaining / known issues / how to run | DONE | all five sections present, updated for D32 |

## Build order

| # | Requirement | Status | Evidence / reason |
|---|---|---|---|
| A1 | `concurrency_demo.py`: reads local.cnf, cleanup + setup, two connections | DONE | `db/tests/concurrency_demo.py` |
| A2 | Scenario 1: A sleeps 15 s on o1, B assigns o2 1 s later; PASS if riders differ and B < 2 s | DONE | A rider 352 (15.02 s), B rider 353 (0.02 s): PASS |
| A3 | Scenario 2: same order; PASS if B gets ERROR 1644 | DONE | B: `ERROR 1644: Order … already has rider …`: PASS |
| A4 | Output in `docs/concurrency_demo_output.txt` | DONE | OVERALL: PASS |
| B1 | Express + mysql2 promise pool + JWT + bcrypt + dotenv + cors | DONE | `server/src` |
| B2 | Parameterized queries only | DONE | `?` placeholders everywhere (`pool.query`, D10) |
| B3 | SIGNAL 45000 → HTTP 400 with the message | DONE | `errors.js`; e.g. "Subtotal Rs 300 is below the restaurant minimum of Rs 1,000" |
| B4 | register / login / me + role middleware | DONE | smoke tests (401/403 cases included) |
| B5 | Customer endpoints: restaurants (area, cuisine, search), restaurant + menu, orders (CALL place_order, save predicted_minutes), mine, detail + history, review, delivery-estimate, recommendations, promos/validate, addresses | DONE | all routes present; smoke 104/104. Cuisine filter uses the M:N table (D30) |
| B6 | Owner: orders, status (assign_rider on accepted; no rider → stay accepted, retry later), menu CRUD | DONE | smoke + E2E. Extra: cancel; DELETE of an item with history → 409 (D13) |
| B7 | Rider: jobs, status (picked_up, delivered), location | DONE | smoke + E2E; location must be inside the service area |
| B8 | delivery-estimate via ETA_SERVICE_URL, fallback `avg_prep + 4·km` | DONE | `services/eta.js`; fallback tested by stopping the service |
| B9 | recommendations from item_association by confidence, excluding cart, `[]` if empty | DONE | smoke "empty cart -> []" |
| B10 | 4 demo logins, password Demo@123, `seed_demo_users.js`, listed in README | DONE | customer Mehwish Gillani, owner of Iqbal's Tandoor (22), rider Imran Mirza, admin |
| B11 | Endpoint test script + saved output | DONE | `server/tests/api_smoke.js` → `docs/api_smoke_output.txt`, **110/110** (incl. `POST /api/addresses`, D36) |
| C1 | React (Vite, Router, MUI, axios): login/register, list with filters, menu + cart + "People also ordered" + ETA, checkout (address, promo, payment), my orders, tracking polling 5 s with timeline, role routing | DONE | `client/src/pages`; `POLL_MS = 5000`; render check 15/15, redesigned UI with desktop + phone screenshots (D36) (checkout shows the default address; stale token → "session expired" login, D33; prices as label-left/amount-right rows, screenshots of every page, D34; app name Dastarkhwan, D35) |
| D1 | Owner dashboard (Accept / Preparing / Ready, menu management); rider jobs (Picked up / Delivered) | DONE | `pages/owner`, `pages/rider` |
| D2 | CHECKPOINT end-to-end script | DONE | `server/tests/e2e_flow.js`, **32/32** (incl. address list after re-login, D33), E2E CHECKPOINT: PASS |
| D3 | `npm run build` compiles | DONE | builds (one 1.1 MB chunk; warning limit raised) |
| E1 | Views: v_restaurant_menu, v_active_orders, v_daily_sales, v_hourly_orders, v_top_items, v_restaurant_performance (RANK per area), v_kpi_summary | DONE | `db/views.sql`; extra v_delivery_accuracy (D19) and the v_restaurant_cuisines helper (D30) |
| E2 | roles.sql: 4 roles, minimal GRANTs, one test user per role, allowed + denied query per role | DONE | `test_roles.py` **16/16**, ROLES mode |
| E3 | queries.sql: 10+ demo queries (3+ table joins, GROUP BY/HAVING, subqueries, CTEs, running revenue, top 3 per area, EXISTS) | DONE | 12 queries → `docs/queries_output.txt` |
| E4 | Admin API (kpis, sales-daily, orders-hourly, top-restaurants, top-items, delivery-accuracy, promo CRUD) | DONE | smoke tests every one |
| E5 | Admin dashboard (Recharts: KPI cards, revenue/day, orders/hour, top restaurants, cancellation rate, predicted vs actual) + promo page | DONE | `pages/admin`; amounts in Rs, chart axes "Rs 12k" (D32) |
| F1 | `ml/fbt.py`: apriori + association_rules, same-restaurant rules → item_association; report count + top 10 | CHANGED (detail) | run **per restaurant**, so every rule is same-restaurant by construction. Rules are 1⇒1 with lift > 1, top 5 per item (D21, D22). Source table is `order_items` (plural naming). **5,879 rules**, `docs/fbt_output.txt` |
| G1 | `train_eta.py`: the 7 features, target actual_minutes, time split, LinearRegression vs GBR, MAE + R², save best (joblib) | DONE | GBR **MAE 4.42 min, R² 0.660** vs LR 4.98 vs formula 7.14 → `ml/models/eta_model.joblib`. `current_load` defined in D24 |
| G2 | FastAPI POST /predict + Express integration | DONE | `ml/eta_service/main.py` (port 8001, D27); render check shows "Delivery ~46 min" |
| G3 | Results in `docs/ml_results.md` | DONE | regenerated by this rebuild |
| H1 | performance.md: EXPLAIN ANALYZE + timings, apply indexes, before/after table | DONE | `db/benchmark.py --reset`: Q4 31.1 → 0.23 ms (~134×), Q3–Q5 12–134× |
| H2 | normalization.md (1NF→3NF, unit_price snapshot intentional) | DONE | updated with PKR example rows |
| H3 | ER diagram in Mermaid | DONE | `docs/er_diagram.md`: 16 tables, units section (whole Rs, phone format, PKT) |
| H4 | viva_notes.md: every procedure, trigger, view, role (what / why / how / examiner Q+A) | DONE | plus change sections D28–D36 |
| H5 | README: synthetic-data statement, setup/run for DB, data, server, client, ML, demo logins, tests, concurrency demo | DONE | statement now covers PKR, fake phones, local street lines, PKT |

## Rules

| # | Requirement | Status | Evidence / reason |
|---|---|---|---|
| R1 | After each slice: run, fix, update PROGRESS + viva notes, commit; never leave the repo broken | DONE | one commit per slice/fix; full rebuild + all suites pass at HEAD |
| R2 | After 3 failed fix attempts: log in Known issues and move on | DONE | Known issues 1–5 in PROGRESS (1 and 5 resolved) |
| R3 | Simple, commented code | DONE | e.g. fee rounding explained in `generate_data.py`, time zone in `server/src/db.js` |
| R4 | Don't change stack or schema unless required; log it | CHANGED | schema changes all logged: D4, D28, D30, D31 (phone CHECK), D32 (whole-rupee CHECKs). No stack change. Faker was removed, not replaced |
| R5 | Servers only in the background for tests, then stopped | DONE | API, ETA service and preview stopped after the render check |
| R6 | "When you return": start commands, demo logins, 5-minute demo script | DONE | PROGRESS → "When you return" (demo table updated: Iqbal's Tandoor, SAVE200, Rs amounts) |

## Localisation checks (this round, D32)

| Check | Result |
|---|---|
| Currency | All money is whole PKR. 0 non-whole orders (CHECK-enforced). UI "Rs 1,250" on every page (render check looks for "Rs " on cart, checkout, orders, tracking, owner menu, admin, promos) |
| Requested price ranges | Biryani Rs 480–600 (asked 450–650); Raita 90–110 (80–120); Cola 110–140 (100–150); burgers 590–890 (500–900); fries 260–330 (250–350); pizza 1,270–2,400 (1,200–2,500); karahi 1,890–2,410 (1,500–2,800); min orders 300–800; flat promos 100–300; percent 10–25 % |
| Delivery fee | Rs 50 + Rs 15/km, 0 mismatches across 100,001 orders (`realism_checks_output.txt`); test T1h + smoke check |
| DECIMAL sizes | `DECIMAL(10,2)` max Rs 99,999,999.99 vs largest order Rs 24,063; revenue sums use `SUM` (DECIMAL(32,2)) |
| Phones | all 8,000 customers + 350 riders in `0300-00000xx`; README explains why |
| Addresses | "House 716, Street 26, G-11/2", "House 81, Murree Road, Saddar, Rawalpindi", "Office 1, Plaza 55, Jinnah Avenue, Blue Area" |
| Time zone | MySQL server default `+05:00` (SET PERSIST, 2026-11-27) and every session `+05:00` (smoke: offset 300 min, `placed_at` = Karachi time); Node `TZ=Asia/Karachi`; admin "live" promo chip uses PKT (was UTC) |
| Date format | day-first "24 Nov 2026, 13:05" in all tables; chart axes "24 Nov" |
| Leftover US defaults | sweep for `$`, USD, `+1-`, en_US, US names, MM/DD: none, except the negative tests that check a `+1-555` number is **rejected** |
