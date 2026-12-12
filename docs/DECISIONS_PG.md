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
