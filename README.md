# Dastarkhwan

**Food delivery, served smart.**

A complete food delivery app for Islamabad and Rawalpindi, built around a relational database. Customers order,
restaurants cook, riders deliver and admins watch the numbers. The business rules live in the database itself: orders
are placed in one transaction, riders are assigned safely when several restaurants accept at once, and a trained model
predicts the delivery time.

*Dastarkhwan* is the cloth spread out for a shared meal in Pakistani homes.

**Contents:**
[Demo](#live-demo) ·
[Two versions](#two-versions-one-design) ·
[Features](#features) ·
[Screenshots](#screenshots) ·
[Architecture](#architecture) ·
[Database](#database-design) ·
[MySQL vs PostgreSQL](#mysql-vs-postgresql) ·
[Data and ML](#data-and-machine-learning) ·
[Results](#results) ·
[Run it](#run-it-yourself) ·
[Project](#project)

## Live demo

**https://dastarkhwan-theta.vercel.app**

The login page has one-click buttons for all four roles. The password is always `Demo@123`.

| Role | E-mail |
|---|---|
| Customer | `customer@demo.test` |
| Restaurant owner | `owner@demo.test` |
| Rider | `rider@demo.test` |
| Admin | `admin@demo.test` |

The free database sleeps when nobody uses it, so the first page can take a few seconds.

**Video** (live PostgreSQL version):

https://github.com/user-attachments/assets/13881f3f-6350-47ab-8ef2-3a6e20159594

## Two versions, one design

Both versions have the same conceptual and logical design, features and API. Only the physical layer differs: data
types, stored code, locking and hosting.

| | MySQL version | PostgreSQL version |
|---|---|---|
| **Branch** | [`main`](https://github.com/Kaif348/dastarkhwan/tree/main) (you are here) | [`postgres`](https://github.com/Kaif348/dastarkhwan/tree/postgres) |
| **Database** | MySQL 8.4 | PostgreSQL 17 |
| **Hosting** | your computer | Neon (database) + Vercel (app and API) |
| **How to run** | [install MySQL, then one build command](#a-mysql-version-on-windows) | [open the live demo](https://dastarkhwan-theta.vercel.app), or [run it locally](#b-postgresql-version-locally) |
| **Best for** | local use and the viva: the original DBMS course project | the live demo |
| **Look** | generated covers with emoji | real food photos |

## Features

| Role | What they can do |
|---|---|
| **Customer** | Search restaurants by name, area and cuisine · see a **predicted delivery time** · get **"People also ordered"** suggestions · use promo codes · pay by card, wallet or cash · follow the order live · write a review |
| **Owner** | Work through orders on a board: accept, prepare, ready, or cancel · get the nearest free rider automatically · add, edit and remove dishes |
| **Rider** | See assigned jobs with pickup and drop-off · mark orders as picked up and delivered |
| **Admin** | See revenue, orders, cancellations, top restaurants and top dishes · compare predicted with actual delivery times · manage promo codes |

Payments are simulated. No real money moves.

## Screenshots

The PostgreSQL version, with the same design as the live demo:

| | |
|---|---|
| ![Restaurant page with cart](docs/screenshots/restaurant_cart_eta.png) | ![Live order tracking](docs/screenshots/order_tracking.png) |
| Menu and cart, with predicted delivery time and "People also ordered" | Live tracking: every step, time left, rider and receipt |
| ![Owner order board](docs/screenshots/owner_kanban.png) | ![Admin dashboard](docs/screenshots/admin_dashboard.png) |
| The restaurant's order board | Admin dashboard, fed by SQL views |

## Architecture

**MySQL version, on your computer**

```mermaid
flowchart LR
    B[Browser] --> R["React app<br/>localhost:5173"]
    R -- "/api" --> A["Express API<br/>localhost:3000"]
    A -- "SQL, CALL place_order" --> M[("MySQL 8.4<br/>food_delivery")]
    A -- "features" --> F["FastAPI ETA service<br/>localhost:8001"]
    F -- "predicted minutes" --> A
```

If the ETA service is off, the API uses a simple formula, so ordering still works.

**PostgreSQL version, live**

```mermaid
flowchart LR
    B[Browser] --> R["React app<br/>Vercel"]
    R -- "/api" --> A["Express API<br/>Vercel function"]
    A -- "pooled connection" --> P[("PostgreSQL 17<br/>Neon")]
    P --- E["predict_eta()<br/>SQL function"]
```

The model runs inside the database, so no paid Python server is needed.

## Database design

**16 tables in third normal form.** [ER diagram](docs/er_diagram.md) · [From one big table to 3NF](docs/normalization.md)

| Group | Tables |
|---|---|
| People | `users`, `addresses`, `riders` |
| Restaurants | `restaurants`, `cuisine`, `restaurant_cuisine`, `menu_category`, `menu_items` |
| Orders | `orders`, `order_items`, `order_status_history`, `payments`, `reviews` |
| Promos | `promotions`, `promo_redemption` |
| Suggestions | `item_association` |

The PostgreSQL version has one extra table for the trained model's coefficients.

**Constraints that protect the data**

| Rule | How |
|---|---|
| One payment, one review and at most one promo per order | `UNIQUE (order_id)` in each of the three tables |
| An owner belongs to a restaurant, a rider login to a rider | `CHECK` that the link matches the role |
| No half rupees, no negative amounts | `CHECK` on prices, fees and totals |
| A dish name appears once per restaurant | `UNIQUE (restaurant_id, name)` |
| Ratings from 1 to 5, percent promos up to 100 | `CHECK` |

**What happens on delete**

| Choice | Used for | Why |
|---|---|---|
| `CASCADE` | order → lines, history, payment, review, promo use; restaurant → menu, promos | These rows mean nothing without their parent. |
| `RESTRICT` (default) | order → customer, restaurant, address, rider; order line → dish | Past orders must never lose their facts. A dish that was ordered is marked unavailable instead. |

**The `unit_price` snapshot.** `order_items.unit_price` looks like a copy of `menu_items.price`, but it is a different
fact: the price *at the moment of the order*. When a price goes up, old receipts stay correct.

## Database highlights

| What | How it works | MySQL | PostgreSQL |
|---|---|---|---|
| **`place_order`** | Checks opening hours, dishes, minimum order and promo, then writes the whole order, or nothing | [procedures.sql](db/procedures.sql) | [functions.sql](https://github.com/Kaif348/dastarkhwan/blob/postgres/db/postgres/functions.sql) |
| **`assign_rider`** | Takes the nearest free rider. `SKIP LOCKED` lets two restaurants accept at once without waiting for each other or sharing a rider | [procedures.sql](db/procedures.sql) | [functions.sql](https://github.com/Kaif348/dastarkhwan/blob/postgres/db/postgres/functions.sql) |
| **Triggers** | Allow only legal status changes, write the history, free the rider, settle the payment, update ratings | [triggers.sql](db/triggers.sql) | [triggers.sql](https://github.com/Kaif348/dastarkhwan/blob/postgres/db/postgres/triggers.sql) |
| **Views** | Nine reporting views, e.g. restaurants ranked within their area with `RANK()` | [views.sql](db/views.sql) | [views.sql](https://github.com/Kaif348/dastarkhwan/blob/postgres/db/postgres/views.sql) |
| **Window functions** | Running revenue, top 3 per area, day-over-day change, customer segments | [queries.sql](db/queries.sql) | [queries.sql](https://github.com/Kaif348/dastarkhwan/blob/postgres/db/postgres/queries.sql) |
| **Roles** | Four roles with only the rights they need. A customer can call `place_order` but cannot write to `orders` | [roles.sql](db/roles.sql) | [roles.sql](https://github.com/Kaif348/dastarkhwan/blob/postgres/db/postgres/roles.sql) |
| **Indexes** | Built for the real queries and [measured](#index-speed-up-mysql) | [indexes.sql](db/indexes.sql) | [indexes.sql](https://github.com/Kaif348/dastarkhwan/blob/postgres/db/postgres/indexes.sql) |

**Order states**, enforced by a trigger:

```mermaid
stateDiagram-v2
    direction LR
    [*] --> placed
    placed --> accepted
    accepted --> preparing
    preparing --> ready
    ready --> picked_up
    picked_up --> delivered
    placed --> cancelled
    accepted --> cancelled
    preparing --> cancelled
    delivered --> [*]
    cancelled --> [*]
```

## MySQL vs PostgreSQL

| Topic | MySQL 8.4 | PostgreSQL 17 |
|---|---|---|
| Automatic ids | `AUTO_INCREMENT` | `GENERATED ALWAYS AS IDENTITY` |
| Fixed value lists | `ENUM` in the column | `CREATE TYPE … AS ENUM` |
| Business logic | procedures with `OUT` parameters | functions that return the id |
| Raise an error | `SIGNAL SQLSTATE '45000'` | `RAISE EXCEPTION` |
| Cart as JSON | `JSON_TABLE` | `jsonb_to_recordset` |
| Time | `DATETIME` in Pakistan time | `TIMESTAMPTZ` |
| Distance | `ST_Distance_Sphere` | own haversine function |
| Nearest free rider | cursor loop + `SKIP LOCKED` | one query + `SKIP LOCKED` |
| Delivery-time model | Python service | SQL function |

[Full comparison with reasons](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/mysql_vs_postgres.md) ·
[Parity report: same tests, same behaviour](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/parity_report.md)

## Data and machine learning

> **All data is synthetic.** It is made up by [generate_data.py](data/generate_data.py) with a fixed seed (42). No real
> people, restaurants or orders are included. Names are random combinations, phone numbers come from one clearly fake
> block (`0300-0000000` to `0300-0000099`) and e-mails use `example.com`. Only the eight delivery areas are real places.

**Size:** 100,000 orders over 180 days, 8,000 customers, 200 restaurants, 350 riders.

**Realism rules**, built in on purpose and [checked with SQL](docs/realism_checks_output.txt):

| Rule | Result |
|---|---|
| Lunch and dinner peaks | busiest hours: 13:00 and 20:00 |
| Busier weekends | 683 orders a day, 500 on weekdays |
| A few restaurants are very popular | the top 10 of 200 get 41% of all orders |
| Some orders are cancelled | 5.8%, more at peak hours |
| Distance costs time | 25.5 min under 2 km, 50.1 min over 8 km |
| Late food gets worse ratings | 4.44 stars on time, 2.20 when over 20 min late |

**"People also ordered".** The apriori algorithm finds dishes that are often bought together, separately for each
restaurant: 5,879 rules ([fbt.py](ml/fbt.py)).

**Delivery time.** Trained on 73,919 orders and tested on the 20,275 newest ones, which the models had never seen:

| Model | Used in | Average error (MAE) | R² |
|---|---|---:|---:|
| **GradientBoosting** (FastAPI) | MySQL version | **4.42 min** | 0.660 |
| **LinearRegression** (SQL function) | PostgreSQL version, live | **4.98 min** | 0.604 |
| Plain formula: 18 min + 2.6 min per km | baseline | 7.14 min | 0.268 |

The linear model is 0.56 minutes less accurate; that is the price of running without a Python server. Because the data is synthetic,
these numbers show that the method works, not how accurate it would be in real life.
Details: [MySQL version](docs/ml_results.md) ·
[PostgreSQL version](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/ml_results_pg.md)

## Results

### Tests

| Test | MySQL | PostgreSQL |
|---|---|---|
| `place_order` | [20/20](docs/place_order_test_output.txt) | [22/22](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/pg/place_order_test_output.txt) |
| Triggers and order states | [51/51](docs/triggers_test_output.txt) | [53/53](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/pg/triggers_test_output.txt) |
| Roles, allowed and denied | [16/16](docs/roles_test_output.txt) | [17/17](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/pg/roles_test_output.txt) |
| Concurrency, two sessions | [2/2 PASS](docs/concurrency_demo_output.txt) | [2/2 PASS](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/pg/concurrency_demo_output.txt) |
| API, all endpoints | [110/110](docs/api_smoke_output.txt) | [118/118](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/pg/api_smoke_output.txt) |
| One order from start to end | [32/32](docs/e2e_output.txt) | [32/32](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/pg/e2e_output.txt) |
| Pages in Chrome | [15/15](docs/ui_render_check.txt) | [14/14](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/pg/ui_render_check.txt) |

Both columns are saved results from a local computer, not from the live site.

### Concurrency demo

Session A assigns a rider and keeps its transaction open for 15 seconds. Session B starts one second later.

| Session B asks for | What happens |
|---|---|
| a rider for a **different** order | gets the next nearest rider in 0.02 s, without waiting |
| a rider for the **same** order | waits for A, then is refused: "already has rider" |

### Index speed-up (MySQL)

Median of 20 runs on 100,000 orders:

| Query | Before | After | Speed-up |
|---|---:|---:|---:|
| Live board: all unfinished orders | 31.10 ms | 0.23 ms | **134×** |
| Cancelled orders in the last week | 25.21 ms | 0.57 ms | **44×** |
| Orders per hour for one week | 23.75 ms | 1.99 ms | **12×** |
| A customer's latest orders | 0.74 ms | 0.50 ms | 1.5× |
| Restaurant menu | 0.31 ms | 0.50 ms | no gain |

Two of the indexes did not help, because their tables are small. [Full report with query plans](docs/performance.md).
PostgreSQL was not benchmarked.

## Run it yourself

### A. MySQL version on Windows

You need [MySQL 8.4](https://dev.mysql.com/downloads/mysql/) (with `mysql` on the PATH), Python 3.13, Node 20 or newer, and Git.

**1. Get the code and install the packages**

```
git clone https://github.com/Kaif348/dastarkhwan.git
cd dastarkhwan
python -m pip install -r data/requirements.txt -r ml/requirements.txt
npm --prefix server install
npm --prefix client install
```

**2. Create a database user.** Open MySQL with `mysql -u root -p` and run this with your own password:

```sql
CREATE USER 'fooddb_app'@'localhost' IDENTIFIED BY 'your-password';
GRANT ALL PRIVILEGES ON food_delivery.* TO 'fooddb_app'@'localhost' WITH GRANT OPTION;
-- only needed for the role tests:
GRANT CREATE USER, CREATE ROLE, DROP ROLE, ROLE_ADMIN ON *.* TO 'fooddb_app'@'localhost';
```

**3. Add the credentials.** Both files are ignored by Git.

- `db/local.cnf`, a new file:
  ```ini
  [client]
  user=fooddb_app
  password=your-password
  host=127.0.0.1
  port=3306
  ```
- `server/.env`: copy [server/.env.example](server/.env.example), then fill in `DB_PASSWORD` and a long random `JWT_SECRET`.

**4. Build everything** (about 2 minutes): tables, data, stored code, demo logins and models.

```
python rebuild_all.py
```

**5. Start it**, in three terminals from the project folder:

```
python -m uvicorn main:app --app-dir ml/eta_service --port 8001
npm --prefix server start
npm --prefix client run dev
```

Open **http://localhost:5173** and log in with a [demo account](#live-demo).

| Also useful | Command |
|---|---|
| Rebuild and run the database and API tests (about 5 minutes) | `python rebuild_all.py --test` |
| Only the concurrency demo | `python db/tests/concurrency_demo.py` |
| Measure the indexes again | `python db/benchmark.py --reset` |

If MySQL answers with error 1419 while creating functions or triggers, run
`SET PERSIST log_bin_trust_function_creators = 1;` as root and build again.

### B. PostgreSQL version locally

You need Node 20 or newer, Python 3.12 or newer, and Git. PostgreSQL itself does **not** have to be installed.

```
git clone -b postgres https://github.com/Kaif348/dastarkhwan.git dastarkhwan-pg
cd dastarkhwan-pg
npm install
npm run pg:install
python -m venv .venv
.venv\Scripts\python -m pip install -r ml/requirements.txt

npm run pg:start
npm run db:reset
npm start
```

Then run `npm run dev` in a second terminal and open **http://localhost:5173**. `npm test` runs all tests, and
`npm run pg:stop` stops the database.

### C. Put your own copy online

Free on Neon and Vercel, in about 30 minutes:
[step-by-step guide](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/DEPLOY_NEON_VERCEL.md).

## Project

### Tech stack

| Layer | MySQL version | PostgreSQL version |
|---|---|---|
| Web app | React 19, MUI, Recharts, Vite | same |
| API | Node.js, Express 5, `mysql2` | Node.js, Express 5, `pg` |
| Login | JWT, bcrypt, four roles | same |
| Database | MySQL 8.4, stored procedures | PostgreSQL 17, PL/pgSQL |
| Data and ML | Python, pandas, scikit-learn, mlxtend, FastAPI | same, FastAPI optional |
| Hosting | local | Vercel, Neon |

### Folders

| Contents | `main` | `postgres` |
|---|---|---|
| Database and its tests | [db/](db/) | [db/postgres/](https://github.com/Kaif348/dastarkhwan/tree/postgres/db/postgres) |
| API | [server/](server/) | [server/](https://github.com/Kaif348/dastarkhwan/tree/postgres/server), [api/](https://github.com/Kaif348/dastarkhwan/tree/postgres/api) (Vercel entry point) |
| Web app | [client/](client/) | [client/](https://github.com/Kaif348/dastarkhwan/tree/postgres/client) |
| Data generator | [data/](data/) | [data/](https://github.com/Kaif348/dastarkhwan/tree/postgres/data) |
| Models | [ml/](ml/) | [ml/](https://github.com/Kaif348/dastarkhwan/tree/postgres/ml) |
| Setup and checks | [rebuild_all.py](rebuild_all.py) | [scripts/](https://github.com/Kaif348/dastarkhwan/tree/postgres/scripts), [dev/](https://github.com/Kaif348/dastarkhwan/tree/postgres/dev) |
| Documents and test results | [docs/](docs/) | [docs/](https://github.com/Kaif348/dastarkhwan/tree/postgres/docs) |

More to read: [viva notes](docs/viva_notes.md) · [design decisions](docs/DECISIONS.md) · [requirements audit](docs/final_audit.md)

### Team & my role

| Name | Focus |
|---|---|
| [Kaif348](https://github.com/Kaif348) (me) | Database logic, transactions, concurrency, data and ML, deployment |
| *Teammate 1* | *add name and focus* |
| *Teammate 2* | *add name and focus* |

### Credits and license

- **Photos:** Wikimedia Commons, CC0 and CC BY. [Every photo with its author](https://github.com/Kaif348/dastarkhwan/blob/postgres/docs/CREDITS.md).
- **License:** [MIT](https://opensource.org/license/mit).
