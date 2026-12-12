# Decisions log: PostgreSQL version

Choices made while porting the project to PostgreSQL / Neon / Vercel, where the
[brief](PG_BRIEF.md) left room. The decisions behind the design itself (D1 to D36) are in
[DECISIONS.md](DECISIONS.md) and still hold.

| # | Part | Decision | Why |
|---|------|----------|-----|
| P1 | 0 | **PostgreSQL 17.12 from the npm package `embedded-postgres`**, in its own `dev/package.json`. Every release of that package is tagged `beta`; the version is pinned. | No PostgreSQL was installed. A separate folder keeps the ~100 MB of server binaries out of the install that Vercel runs. |
| P2 | 0 | `dev/pg_local.js` drives `initdb` / `pg_ctl` directly, not the package's JavaScript class. | The class ties the server to the life of the script. With `pg_ctl` it keeps running in the background until `npm run pg:stop`. |
| P3 | 0 | The local app role is **not a superuser** (only CREATEDB, CREATEROLE), and the cluster clock is UTC. | Neon gives you the same. Anything that needs more rights, or forgets Pakistan time, fails locally first. |
| P4 | 0 | One root `package.json` with npm **workspaces** (`client`, `server`) and one lock file. | One `npm install` for you and for Vercel. |
| P5 | 1 | The MySQL SQL files moved to `db/mysql/` (reference only); the port is in `db/postgres/`. | Both can be compared side by side. Two schemas in one folder would be confusing. |
| P6 | 1 | **Case-insensitive text.** MySQL's collation ignores case and accents. `users.email`, `promotions.code`, `cuisine.name`, `menu_category.name` and `menu_items.name` use an ICU collation with the same rule (`ci_ai`); name search uses `ILIKE`. | Otherwise `welcome10` would stop working and two accounts could differ only in the case of the email: a change of the logical design. |
| P7 | 1 | `UNSIGNED` columns became `INTEGER` with a `CHECK (... >= 0)` (four extra `chk_*_unsigned` constraints). | PostgreSQL has no unsigned integers; the rule is kept. |
| P8 | 1 | 10 extra indexes on foreign keys. | InnoDB creates those by itself, PostgreSQL does not. The seven performance indexes are unchanged. |
| P9 | 1 | Pakistan time: `ALTER DATABASE ... SET timezone = 'Asia/Karachi'`, and functions and views also say `AT TIME ZONE 'Asia/Karachi'`. | A server setting is not possible on Neon. Explicit zones keep the results right even if the setting is missing. |
| P10 | 1 | `assign_rider` uses `ORDER BY distance LIMIT 1 FOR UPDATE SKIP LOCKED` instead of a cursor loop. | InnoDB locks every row it scans, so MySQL needed the loop. PostgreSQL locks only the returned row. Same result. |
| P11 | 1 | A cart line without `item_id` gives "Every item needs an item_id" (400). | MySQL's `JSON_TABLE` error ended as a 500. No other message changed. |
| P12 | 1 | `roles.sql` creates **no test logins**. The role test makes its own with random passwords and drops them. | The MySQL logins had published passwords but were limited to localhost. A Neon database is reachable from the internet. |
| P13 | 1 | `db:setup` never deletes anything; it stops if the tables exist. Only `db:reset` drops. | Running the wrong command against Neon must not lose data. |
| P14 | 2 | **All 100,000 orders kept.** The database is 145 MB, below the 300 MB limit in the brief. | No reduction needed. |
| P15 | 2 | The generator loads with `COPY` instead of multi-row `INSERT`. | Far fewer round trips, which matters when loading into Neon over the internet. The random numbers are untouched, so the data equals the MySQL data. |
| P16 | 3 | `predicted_minutes` of the test period is filled by the **linear** model, not by boosting. | The dashboard then shows the error of the model customers really get (4.98 min), not a better one that is not running. |
| P17 | 3 | `eta_model_coefficients` is an extra table beside the 16. | It holds a trained model, not business data; the brief asks for it. |
| P18 | 3 | `ml/models/eta_model.joblib` (0.6 MB) is committed. | The optional FastAPI host has no database access to train with. |
| P19 | 4 | **Duplicates stay HTTP 409**, although the brief mentions 400 for unique violations. CHECK violations are 400. | The brief also says every endpoint stays identical, and the MySQL version answers 409; the client and the tests expect it. |
| P20 | 4 | Wrong types, too long texts and unknown references in a request give 400. | Some of these were a 500 in the MySQL version. |
| P21 | 4 | `bcrypt` replaced by `bcryptjs` (same hashes). | Pure JavaScript: no compiled binary that has to match Vercel's Linux. |
| P22 | 4 | `source` in the estimate stays `ml` / `fallback`; both models count as `ml`. | Same response values as before. |
| P23 | 4 | Vercel region `sin1` (Singapore); the guide uses Neon in Singapore. | Every request makes a few queries, so function and database must be close together, and near Pakistan. |
| P24 | 5 | All 83 photos come from **Wikimedia Commons** (CC0 and CC BY), found through the Openverse search API. Unsplash and Pexels were not used. | The Commons website itself was not reachable from this network, but its image server and Openverse were. Every file has a clear licence and author; Unsplash and Pexels need an API key for automated use. |
| P25 | 5 | Every photo was looked at before use. Files with people, brand logos or an unclear origin were left out. | Brief: no people, logos or brands. Some photos show a close match, not the exact dish (Beef Chilli Dry = beef stir-fry, Breakfast Wrap = chicken wrap). |
| P26 | 5 | The photo is chosen in the client from the dish or restaurant name (`client/src/photos.js`). | The schema stays at the same 16 tables, so there is no image column. The same restaurant always gets the same photo. |
| P27 | 5 | Photo credits are also a page of the site (`/photo-credits.html`), linked in the footer. | CC BY asks for credit where the photos are shown. |
| P28 | 5 | Muted texts use MUI 9's `textSecondary`. | The old `text.secondary` value was ignored by MUI 9, so they were shown in the main text colour. |
| P29 | 7 | The order and owner screenshots show orders staged in the local database with back-dated times. They were removed again by `db:reset`. | A board with eight orders at different steps cannot be made in one minute of real time. |
| P30 | 7 | `README.md` was rewritten for this branch; the MySQL documents in `docs/` keep their old paths. | They describe the frozen version. The SQL files they mention are now in `db/mysql/`. |
| P31 | 8 | In the guide, `git push` comes **before** the Vercel import, not last as in the brief. | Vercel reads the code from GitHub. |
