# MySQL and PostgreSQL: what changed and why

The design is the same in both versions: 16 tables, keys, constraints, ON DELETE rules, order states, business
rules and API. Only the way it is written in SQL changed. MySQL files: [db/mysql/](../db/mysql/). PostgreSQL files:
[db/postgres/](../db/postgres/). Proof that both behave the same: [parity_report.md](parity_report.md).

## Overview

| Topic | MySQL 8.4 | PostgreSQL 17 |
|---|---|---|
| Automatic ids | `AUTO_INCREMENT` | `GENERATED ALWAYS AS IDENTITY` |
| Fixed value lists | `ENUM('placed', …)` in the column | `CREATE TYPE order_status AS ENUM (…)` |
| Positive numbers | `INT UNSIGNED` | `INTEGER` + `CHECK (… >= 0)` |
| Time | `DATETIME`, session set to `+05:00` | `TIMESTAMPTZ(0)`, shown with `AT TIME ZONE 'Asia/Karachi'` |
| Upper/lower case | ignored everywhere (collation) | collation `ci_ai` on 5 columns, `ILIKE` for search |
| Raise an error | `SIGNAL SQLSTATE '45000'` | `RAISE EXCEPTION` (`P0001`) |
| Business logic | procedures with `OUT` parameters | functions that return the id |
| Triggers | code inside the trigger | trigger + trigger function |
| Cart as JSON | `JSON_TABLE` | `jsonb_to_recordset` |
| Distance | `ST_Distance_Sphere` | own haversine function |
| Nearest free rider | cursor loop + `SKIP LOCKED` | `ORDER BY … LIMIT 1 FOR UPDATE SKIP LOCKED` |
| Foreign key indexes | created automatically | created by us |
| Delivery-time model | Python service | SQL function (Python service optional) |

## Details

### IDENTITY instead of AUTO_INCREMENT
Both count up. `GENERATED ALWAYS` also refuses a hand-written id, unless you say `OVERRIDING SYSTEM VALUE`.
After the bulk load, the generator sets every counter to the highest id.

### ENUM types
In PostgreSQL an ENUM is a type of its own. Seven types are created once and used by tables and functions.
A wrong value gives error `22P02` (MySQL: `1265 Data truncated`).

### SIGNAL and RAISE
All messages are word for word the same, e.g. `Restaurant is closed (hours 22:47-23:47)`. The API turns error code
`P0001` into HTTP 400, exactly as it did with SQLSTATE `45000`.

### Functions instead of procedures
`CALL place_order(…, @id)` became `SELECT place_order(…)`. A function runs inside the caller's transaction, and any
exception undoes all of its work, so the explicit `START TRANSACTION` and `ROLLBACK` handler are gone. The functions are
`SECURITY DEFINER` with a fixed `search_path`: a customer may place an order without having any right on the tables.

### Trigger functions
PostgreSQL separates *when* (the trigger) from *what* (a function returning `NEW`). A trigger can have a `WHEN`
condition, so updates that leave the status alone never start the function. The generator switches the triggers'
work off with the setting `app.loading_history`, which lasts only for its own transaction.

### Distance: haversine
`ST_Distance_Sphere` would need the PostGIS extension. `fn_distance_km` uses the haversine formula with an Earth radius of 6,371 km (MySQL: 6,370.986 km).
The average, lowest and highest delivery fee over 100,000 orders are the same in both versions.

### JSON_TABLE and jsonb_to_recordset
Both turn the cart `[{"item_id": 12, "qty": 2}]` into rows that can be joined with `menu_items`. A cart line without
`item_id` now gives a clear error; in MySQL it ended as a server error.

### Locks
InnoDB locks every row it reads, so MySQL needed a loop to lock one rider at a time. PostgreSQL locks only the row
it returns, so one statement is enough. The test with two sessions gives the same result.

### Time zone
MySQL stored Pakistan time as plain text-like values. `TIMESTAMPTZ` stores the exact moment, and Pakistan time is only
the display. This is safer in the cloud, where servers run on UTC. One trap: `now()` has microseconds and
`TIMESTAMPTZ(0)` **rounds**, so it can land one second in the future. The functions cut them off with `date_trunc('second', now())`.

### Roles
The same four roles with the same rights. MySQL gives rights per table and host (`'x'@'localhost'`). PostgreSQL roles
belong to the whole server and have no host part, so no test logins with known passwords are created.

### Serverless connections
On a normal server one pool of connections lives for days. On Vercel every copy of the function has its own pool and
may disappear at any time. Therefore:
- at most 3 connections per copy, opened only when needed
- Neon's **pooled** address shares the real connections (PgBouncer). A connection may change between transactions,
  so the API keeps no session settings and runs multi-step work inside one transaction
- the **direct** address is used only for loading data

### The model inside the database
A linear regression is eight numbers: an intercept and seven coefficients. They are stored in `eta_model_coefficients`, and
`predict_eta()` multiplies and adds. That costs 0.56 minutes of accuracy compared with gradient boosting, but no
server is needed. Details: [ml_results_pg.md](ml_results_pg.md).
