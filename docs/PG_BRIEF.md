WORKSPACE RULES (strict):
- Work ONLY in C:\Users\kaifu\Projects\dastarkhwan-pg on git branch "postgres". NEVER modify, run git commands in, or push from C:\Users\kaifu\Projects\food-delivery or branch main. The MySQL version is frozen.
- Run fully autonomously until everything is done. I am asleep. NEVER ask me questions or wait for confirmation. When something is ambiguous, choose the simplest option consistent with this brief, log it in docs/DECISIONS_PG.md, and continue.
- Never trigger anything that needs admin rights, UAC prompts, installers, logins, or my accounts (no Neon/Vercel/GitHub sign-in). Do not push. Commit locally after every working part.
- If a part fails after 3 honest attempts, log the real error under "Known issues" in docs/PROGRESS_PG.md and move to the next part. Never leave the repo broken.
- Never print or commit secrets. .env files stay git-ignored.
- Do not leave servers running in the foreground; start them in the background only for tests, then stop them.
- First, save this whole prompt as docs/PG_BRIEF.md and re-read it before each part. Keep docs/PROGRESS_PG.md updated after each part (done / in progress / remaining / known issues).

GOAL
Turn this project into a version that is fully deployable on the web for free: PostgreSQL on Neon, React frontend + Express API on Vercel, ML without a paid server. The conceptual and logical database design must stay IDENTICAL to the MySQL version: same 16 tables, columns, keys, relationships, constraints, ON DELETE rules, status state machine, business rules, API endpoints and request/response shapes, and all frontend features. Only the physical/implementation layer changes. Also replace all emoji/doodle artwork with real food photography.

PART 0 — Local Postgres for development (no admin rights)
- If PostgreSQL 16+ is already installed and usable, use it. Otherwise use the npm package "embedded-postgres" (runs Postgres binaries without installation) in a small script dev/pg_local.js that starts/stops a local cluster on port 5433.
- Everything must work with a single env var DATABASE_URL (local now, Neon later). Put the local one in server/.env and document both in server/.env.example.

PART 1 — Database port (db/postgres/)
- schema.sql: same tables/columns/constraints. AUTO_INCREMENT → GENERATED ALWAYS AS IDENTITY; ENUMs → CREATE TYPE; keep DECIMAL, CHECK, UNIQUE, FKs with identical ON DELETE rules; timestamps as TIMESTAMPTZ, app displays Asia/Karachi.
- functions.sql: place_order and assign_rider as PL/pgSQL functions with identical logic and identical error messages. place_order: one transaction, jsonb_to_recordset for items, promo row locked FOR UPDATE, all validations, RAISE EXCEPTION on errors, writes orders/order_item/payment/promo_redemption and increments promo usage. assign_rider: nearest available rider using a haversine SQL function, FOR UPDATE SKIP LOCKED. Keep the retry-on-next-status behaviour when no rider is free.
- triggers.sql: same 4 behaviours as trigger functions (status history; state machine incl. cancellation rule; delivered_at/actual_minutes; free rider on delivered/cancelled; rating recompute on review). Keep the generator's history-load bypass.
- views.sql (same 7 views incl. RANK() per area), indexes.sql (same indexes), roles.sql (same 4 roles with minimal grants, written so it also works on Neon; document any Neon limits), queries.sql (same 10+ demo queries).
- ML in the database: table eta_model_coefficients + SQL function predict_eta(distance_km, hour, day_of_week, is_weekend, avg_prep_minutes, items_count, current_load) implementing the trained LinearRegression. item_association table filled from FBT rules.
- scripts: npm run db:setup (runs all SQL files in order against DATABASE_URL), npm run db:seed (generator + FBT + ETA coefficients), npm run db:reset (drop + setup + seed). These are what I will run against Neon tomorrow.

PART 2 — Data
- Port data/generate_data.py to psycopg (seed 42, same realism rules, PKR prices, real Islamabad/Rawalpindi areas, fake 0300-00000xx phones, Pakistani addresses, cuisine-matched menus, demo users with password Demo@123).
- Neon free tier storage is small: measure total DB size locally; if above ~300 MB, reduce order count (e.g. 30k) and log it. Rerun realism checks and save output.

PART 3 — ML
- train_eta.py: train LinearRegression and GradientBoostingRegressor (time-based split), report MAE/R2 of both plus the formula baseline in docs/ml_results_pg.md honestly, and export the LinearRegression coefficients into eta_model_coefficients.
- Primary production path: /api/delivery-estimate uses SQL predict_eta (works on Vercel, no extra server).
- Optional enhancement: keep the FastAPI GBR service deployable (Dockerfile or render.yaml for a free host). If env var ETA_SERVICE_URL is set, the API calls it with a short timeout and falls back to SQL predict_eta. Document this in the deploy guide as optional.
- fbt.py writes rules into item_association via DATABASE_URL.

PART 4 — Backend
- Keep Express and every endpoint identical. Replace mysql2 with node-postgres (pg) using DATABASE_URL with SSL when not local, and a small pool suitable for serverless (Neon pooled connection string). CALL → SELECT function(...). Map Postgres RAISE EXCEPTION (SQLSTATE P0001 and check/unique violations) to HTTP 400 with the same messages as before.
- Make the app run both locally (npm start) and as a Vercel serverless function (api/index.js exporting the Express app). Config only from env vars: DATABASE_URL, JWT_SECRET, CORS_ORIGIN, ETA_SERVICE_URL (optional).

PART 5 — Frontend: real photos + polish
- Remove ALL emoji/doodle/gradient-emoji artwork from restaurant cards, banners and menu items.
- Use real food photographs from free-license sources only (Unsplash, Pexels, or Wikimedia Commons CC0/CC-BY). Download them into client/public/img/ (cuisine covers for restaurants: biryani, karahi, BBQ/tandoor, burgers, pizza, shawarma, Chinese, cafe/bakery, desserts, drinks, etc.; a few per cuisine so cards differ; menu-item thumbnails mapped by dish name/category with sensible fallbacks). Resize/compress with sharp to WebP, ≤150 KB each, lazy-loaded, with alt text. Record photographer/source/license for every image in docs/CREDITS.md and a short credit line in the footer.
- No photos of people or logos/brands. Keep the Dastarkhwan design system (warm palette, Inter/Poppins), make cards feel varied and premium (photo, name, area, cuisine chips, rating, ETA, min order in Rs).
- If image downloads fail, fall back to tasteful text-only cards (restaurant initial on a solid brand colour, no emoji), and log it.
- API base URL: same-origin /api on Vercel, VITE_API_URL locally. Add vercel.json (SPA rewrites + API routing).

PART 6 — Tests (all must pass against the local Postgres)
- Port and run: test_place_order, test_triggers, roles test, concurrency_demo (two connections: SKIP LOCKED scenario PASS + duplicate-assignment scenario PASS), API smoke, E2E order flow (customer → owner accept → rider assigned → preparing → ready → picked_up → delivered → review), client build.
- docs/parity_report.md: MySQL vs Postgres — same test cases, same outcomes, sample API responses compared.

PART 7 — Screenshots & README (this branch only)
- Retake screenshots with the real photos: 4 crisp desktop close-ups at 1440px width, 2x device scale (restaurant page with cart + ML estimate + "People also ordered", live order tracking, owner kanban, admin dashboard) into docs/screenshots/pg/.
- README on this branch: title, tagline, "Live demo: <placeholder>", demo logins, 2×2 screenshot table with one-line captions, architecture diagram (Mermaid: Vercel React → Vercel Express API → Neon Postgres; optional FastAPI), database highlights with links to the SQL files, ML results, synthetic-data statement, local setup steps, link to docs/mysql_vs_postgres.md, credits.
- docs/mysql_vs_postgres.md: what changed and why (IDENTITY vs AUTO_INCREMENT, ENUM types, SIGNAL vs RAISE, procedures vs functions, trigger functions, ST_Distance_Sphere vs haversine, JSON_TABLE vs jsonb_to_recordset, roles, serverless pooling).
- docs/README_MAIN_VERSIONS_SNIPPET.md: a short "Versions" section I can paste into the main branch README later (do NOT edit main yourself).

PART 8 — Deployment guide (for me, tomorrow)
- docs/DEPLOY_NEON_VERCEL.md with exact click-by-click steps: create Neon project → copy pooled + direct connection strings → set DATABASE_URL locally → npm run db:reset against Neon → verify script (row counts, functions/triggers/views exist, test place_order with rollback) → import repo in Vercel (branch postgres, root/framework settings, env vars DATABASE_URL, JWT_SECRET, CORS_ORIGIN) → deploy → post-deploy checklist (login, place order, owner accept, rider deliver, admin dashboard) → optional FastAPI on a free host → git push -u origin postgres.
- Add scripts/verify_deploy.js that hits the live URL's key endpoints and prints PASS/FAIL.

FINISH
- Final commit on branch postgres. At the top of docs/PROGRESS_PG.md write a "When you wake up" section: summary table of every test result, what was reduced/changed and why, known issues, and the exact numbered steps I must do next.
