# Progress

## Frontend sync (2026-12-18)

The MySQL version now has the same frontend as the PostgreSQL version: same photos, cards, pages and texts.
Server, database, data and models were not changed. Details: [DECISIONS.md](DECISIONS.md) (D37–D39).

**What changed**
- `client/`: everything from the `postgres` branch, incl. food photos, photo mapping and footer credit; plus [CREDITS.md](CREDITS.md)
- README updated, new screenshots from the MySQL version, `LICENSE` (MIT) added
- `render_check.py`: one page is now loaded in real time (D38)

| Test (local MySQL) | Result |
|---|---|
| `npm install` and build | OK |
| API smoke test | [110/110](api_smoke_output.txt) |
| E2E: order → accept + rider → preparing → ready → picked up → delivered → review | [32/32](e2e_output.txt) |
| Pages in Chrome | [15/15](ui_render_check.txt) |
| `place_order` / triggers / roles | [20/20](place_order_test_output.txt) / [51/51](triggers_test_output.txt) / [16/16](roles_test_output.txt) |
| Concurrency, two sessions | [2/2](concurrency_demo_output.txt) |

**Known issues**
- The admin charts fall to almost zero after 24 Nov: the synthetic data ends there, and this database has a few later
  test orders. `python rebuild_all.py` gives clean charts again, but deletes those orders.
- The GitHub repository looks private: its links (and the README video) give 404 when not logged in. All linked paths exist on `origin/postgres`.
- `db/benchmark.py` still writes its older wording ("about 8× to over 100×") into `performance.md` when it is run again; `db/` was off limits here.

**Roll back:** `git checkout pre-frontend-sync` shows the old state; `git checkout pre-frontend-sync -- client` restores only the old frontend.

---

_Brief: [PROJECT_BRIEF.md](PROJECT_BRIEF.md). Every judgement call: [DECISIONS.md](DECISIONS.md) (D1–D39)._

## Done (all slices A–H)
| Slice | Result | Evidence |
|---|---|---|
| S0–S3 | schema, seeded data, procedures, triggers | place_order **20/20**, triggers **51/51** |
| A | two-session concurrency demo | **2/2 PASS**: [concurrency_demo_output.txt](concurrency_demo_output.txt) |
| B (S4) | Express API: 33 route handlers incl. admin; demo users | smoke **104/104**: [api_smoke_output.txt](api_smoke_output.txt) |
| C (S5) | React customer flow | `npm run build` OK |
| D (S6) | owner + rider pages; **E2E checkpoint** | E2E **32/32 PASS**: [e2e_output.txt](e2e_output.txt); render check **14/14**: [ui_render_check.txt](ui_render_check.txt) |
| E (S7) | 8 views, 4 roles, 12 demo queries, admin API + Recharts dashboard + promos | roles **16/16**: [roles_test_output.txt](roles_test_output.txt); [queries_output.txt](queries_output.txt) |
| F (S8) | apriori "people also ordered" | **5,879 rules**: [fbt_output.txt](fbt_output.txt) |
| G (S9) | ETA model + FastAPI | GBR **MAE 4.42 min** vs formula 7.14: [ml_results.md](ml_results.md) |
| H (S10) | performance, normalization, ER, viva notes, README | Q4 **134× faster** with indexes: [performance.md](performance.md) |
| change (D36) | **Frontend redesign** (UI only): theme (terracotta/saffron/cream, Poppins + Inter), restaurant cards with generated covers, menu with steppers + sticky cart / phone bottom bar, two-column checkout with inline add-address (`POST /api/addresses`, additive), icon timeline + ETA countdown, owner kanban, rider big-button cards, admin KPI icons; skeletons, empty states, favicon | build OK; smoke **110/110**; E2E 32/32; render **15/15**; 21 screenshots (desktop + phone) in [screenshots/](screenshots/) |
| change (D35) | App renamed **Dastarkhwan** ("Food delivery, served smart"): navbar, login logo + tagline, per-page tab titles, README, package names; DB stays `food_delivery` | render 14/14 (name + tab title checked on every page) |
| fix (D34) | Prices: shared `formatRs()` + `<PriceRow>` (label left, amount right) on every page; root cause was MUI 9 ignoring `justifyContent`/`alignItems`/`flexWrap` props (moved to `sx`) and old TextField props (now `slotProps`) | render 14/14 incl. "no label glued to a price"; screenshots of all 14 pages in [screenshots/](screenshots/) |
| fix (D33) | Checkout "Deliver to" empty after re-login: stale-token 401 now logs out → "session expired" login that returns to the page; Checkout shows address errors; seed guarantees the demo customer a default address | E2E **32/32**, render **14/14**, smoke 104/104 |
| fix (D32) | PKR whole rupees everywhere (prices, min orders, promos, fee Rs 50 + Rs 15/km) + "Rs 1,250" UI; fake phones `0300-00000xx`; local street lines; Asia/Karachi clock (MySQL sessions `+05:00`) | all suites pass; [final_audit.md](final_audit.md) |
| fix (D31) | Pakistani names + `03XX-XXXXXXX` mobiles (same seed; orders unchanged); phone CHECK + register validation | all suites pass |
| fix (D30) | 16 tables: `users` (customers merged in), `cuisine` + `restaurant_cuisine` (M:N), `menu_category`, `promo_redemption`; ER diagram regenerated | rebuilt; all suites pass; ER = live schema (16/16 tables, 21/21 FKs) |
| fix (D29) | 8 real areas (Islamabad sectors + Saddar, Rawalpindi), regenerated with seed 42 | geography check **PASS**: [check_areas_output.txt](check_areas_output.txt); all suites pass |
| fix (D28) | status `confirmed` → `accepted`; brief audit: [brief_audit.md](brief_audit.md) | rebuilt from empty schema; all suites pass incl. 2 new guard tests: [status_enum_check.txt](status_enum_check.txt) |

Final full check: `python rebuild_all.py --test` rebuilt everything from an empty schema
and passed all 15 steps. Then, with all three services running, the render check
passed 13/13, and the menu page showed "Delivery ~24 min (ML model)".

## In progress
- nothing

## Remaining
- nothing required by the brief. Optional: export `docs/er_diagram.md` to PNG (paste it into https://mermaid.live).

## Known issues
1. ~~**Role assignment needs ROLE_ADMIN.**~~ **Resolved 2026-11-26.** `db/admin_once.sql` was run as a MySQL admin.
   `test_roles.py` now reports `assignment mode: ROLES (GRANT role TO user)`: each test user holds its role
   (`GRANT customer_role@% TO fd_customer@localhost` etc.), and 16/16 pass ([roles_test_output.txt](roles_test_output.txt)).
   The fallback (D16) is still in the code, for a fresh MySQL install without the grant.
2. `SHOW GRANTS FOR <role>` is not available to `fooddb_app` (needs `mysql.user`). The role test prints each test user's own grants instead (D17).
3. Re-running `data/generate_data.py` empties `users` and `item_association`. Run `rebuild_all.py`, or afterwards `npm run seed` (server/) + `python ml/fbt.py` + `python ml/train_eta.py` (D23).
4. Each E2E run leaves one real, completed order (0-minute delivery, because it is instant). Such orders are excluded from ML training (D26).
5. ~~The MySQL **server's** default time zone was UTC.~~ **Resolved 2026-11-27:** an admin ran `SET PERSIST time_zone = '+05:00'`, so `@@global.time_zone` is now `+05:00` and a plain `mysql` prompt shows Pakistan time. Every connection this project opens (API pool, SQL tests, concurrency demo) still sets `'+05:00'` itself (D32), so the project also works on a server left at UTC. Smoke rerun afterwards: 104/104.

## How to run (summary)
```
python rebuild_all.py --test                                       # rebuild + all tests
python -m uvicorn main:app --app-dir ml/eta_service --port 8001     # terminal 1: ML service
cd server && npm start                                             # terminal 2: API :3000
cd client && npm run dev                                           # terminal 3: UI  :5173
```

---

## When you return

### 1. Check the database (10 s)
```
Get-Service MySQL84                                   # Status should be "Running"
cmd /c "mysql --defaults-extra-file=db\local.cnf food_delivery -e ""SELECT COUNT(*) AS orders FROM orders; SELECT COUNT(*) AS rules FROM item_association; SELECT email, role FROM users WHERE password_hash IS NOT NULL; SELECT MIN(price), MAX(price) FROM menu_items;"""
```
Expect about 100,000 orders, 5,879 rules, 4 demo logins (users with a password) and menu prices from Rs 40 to about Rs 3,300. If anything is missing: `python rebuild_all.py`.

### 2. Start everything (three PowerShell terminals)
```
# Terminal 1 - ML ETA service
cd c:\Users\kaifu\Projects\food-delivery
python -m uvicorn main:app --app-dir ml/eta_service --port 8001

# Terminal 2 - API
cd c:\Users\kaifu\Projects\food-delivery\server
npm start

# Terminal 3 - web app
cd c:\Users\kaifu\Projects\food-delivery\client
npm run dev
```
Open **http://localhost:5173**. (`ml/models/eta_model.joblib` exists now. If it's ever missing, run `python ml/train_eta.py`.)

### 3. Demo logins (password `Demo@123`; the login page has one-click buttons)
| Login | Role | Who |
|---|---|---|
| `customer@demo.test` | customer | Mehwish Gillani (the customer with the most orders), home address House 716, Street 26, G-11/2 |
| `owner@demo.test` | owner | Iqbal's Tandoor (restaurant 22, Blue Area, open 24 h) |
| `rider@demo.test` | rider | Imran Mirza (rider 1, placed at that restaurant) |
| `admin@demo.test` | admin | Administrator |

All money on screen is Pakistani rupees ("Rs 1,250"), and all times are Pakistan time.

### 4. Five-minute demo script
Use two browser windows: a normal one and a private one, so you can be logged in as two roles at once.

| Time | Who | Do | Say (what it proves) |
|---|---|---|---|
| 0:00 | guest | Restaurants page: filter Area (**Blue Area**, F-7, … Saddar) + Cuisine, search "Iqbal" | Parameterized filters, fixed list of 8 real areas, `fn_is_open` computed live |
| 0:30 | customer | Open **Iqbal's Tandoor** (Blue Area, minimum order Rs 500). Add Mutton Karahi (Rs 2,120). The **"People also ordered"** box suggests Garlic Naan (≈62%) | Apriori rules from 94k baskets (`item_association`) |
| 1:00 | customer | Note "Delivery ~N min (**ML model**)". Stop terminal 1 and refresh: it now says "estimate". Restart terminal 1 | FastAPI model with a safe fallback (MAE 4.4 vs 7.1 min) |
| 1:30 | customer | Checkout: promo `SAVE200` → "Promo code has expired". `WELCOME10` → −10% (max Rs 300). Fee shown on the order = Rs 50 + Rs 15/km. Pay with cash, Place order | `check_promo` / `place_order` SIGNAL messages reach the UI unchanged |
| 2:00 | owner (private window) | Orders page: the new order appears (5 s polling). Click **Accept** → "Rider … assigned" | `assign_rider` (row locks + SKIP LOCKED) |
| 2:30 | customer | Tracking page: the timeline moves to Accepted, rider name shown | `order_status_history` written by trigger |
| 2:45 | owner | **Preparing**, then **Ready** | trigger state machine (only legal next steps are offered) |
| 3:00 | rider (log the owner out, log in as rider) | **Picked up**, then **Delivered** | trigger sets `delivered_at` and `actual_minutes`, frees the rider, cash → paid |
| 3:30 | customer | Timeline complete. Leave a 5★ review | review triggers recompute `rating_avg` |
| 4:00 | admin | Dashboard: KPI cards, revenue/day, orders/hour (lunch and dinner peaks), predicted vs actual, top restaurants. Promos: deactivate one | 8 views, window functions (RANK per area) |
| 4:30 | terminal | `python db/tests/concurrency_demo.py` (35 s); meanwhile show `docs/performance.md` (Q4 31.1 ms → 0.23 ms) | concurrency and indexing evidence |

Backup if something misbehaves: `python rebuild_all.py --test` reproduces everything and
prints a pass/fail summary.
