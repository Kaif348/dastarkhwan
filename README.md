# Dastarkhwan

**Food delivery, served smart.** A complete food delivery app for Islamabad and Rawalpindi, built around a
PostgreSQL database. Customers order, restaurants cook, riders deliver, and the delivery time is predicted by a
model that runs inside the database.

**Live demo:** `https://dastarkhwan-theta.vercel.app

| Role | E-mail | Password |
|---|---|---|
| Customer | `customer@demo.test` | `Demo@123` |
| Restaurant owner | `owner@demo.test` | `Demo@123` |
| Rider | `rider@demo.test` | `Demo@123` |
| Admin | `admin@demo.test` | `Demo@123` |

This is the **PostgreSQL version** (branch `postgres`). The original **MySQL version** is on branch `main`.
Both have the same frontend.
[What changed and why](docs/mysql_vs_postgres.md)

## Screenshots

| | |
|---|---|
| ![Restaurant page with cart](docs/screenshots/pg/restaurant_cart_eta.png) | ![Live order tracking](docs/screenshots/pg/order_tracking.png) |
| Menu and cart, with a predicted delivery time and "People also ordered" | Live tracking: every step, time left, rider and receipt |
| ![Owner board](docs/screenshots/pg/owner_kanban.png) | ![Admin dashboard](docs/screenshots/pg/admin_dashboard.png) |
| The restaurant's order board | Admin dashboard, fed by SQL views |

Video of the MySQL version (same features; recorded before both versions got this design):

https://github.com/user-attachments/assets/b64d549b-334e-4f82-af34-447d5a20e09f

## How it fits together

```mermaid
flowchart LR
    B[Browser] --> R["React app<br/>(Vercel)"]
    R -- "/api" --> A["Express API<br/>(Vercel function)"]
    A -- "pooled connection" --> P[("PostgreSQL<br/>(Neon)")]
    A -. "optional" .-> F["FastAPI<br/>better ETA model"]
    G["Python: data generator,<br/>model training"] -- "npm run db:reset" --> P
```

## Database
16 tables in third normal form ([ER diagram](docs/er_diagram.md)), plus one table for the trained model.

| What | Where |
|---|---|
| Tables, types, keys, constraints | [schema.sql](db/postgres/schema.sql) |
| `place_order`: checks and writes a whole order, or nothing | [functions.sql](db/postgres/functions.sql) |
| `assign_rider`: nearest free rider, safe when several restaurants accept at once (`FOR UPDATE SKIP LOCKED`) | [functions.sql](db/postgres/functions.sql) |
| Order states, history, rider release, ratings | [triggers.sql](db/postgres/triggers.sql) |
| Reports, e.g. ranking per area with `RANK()` | [views.sql](db/postgres/views.sql) |
| Four roles with only the rights they need | [roles.sql](db/postgres/roles.sql) |
| Indexes | [indexes.sql](db/postgres/indexes.sql) |
| Model coefficients and `predict_eta()` | [ml.sql](db/postgres/ml.sql) |
| Demo queries | [queries.sql](db/postgres/queries.sql) |

## Machine learning

**Delivery time.** Trained on 73,919 orders, tested on the 20,275 newest ones ([details](docs/ml_results_pg.md)):

| Model | Average error | R² |
|---|---:|---:|
| Plain formula (18 min + 2.6 min per km) | 7.14 min | 0.268 |
| **Linear regression, used in the app** (SQL function) | **4.98 min** | 0.604 |
| Gradient boosting (optional FastAPI service) | 4.42 min | 0.660 |

**People also ordered.** 5,879 rules from the apriori algorithm, one set per restaurant.

## Synthetic data
All data is **made up** by [generate_data.py](data/generate_data.py) (fixed seed 42): 8,000 customers, 200 restaurants,
350 riders and 100,000 orders over 180 days. No real people, restaurants or orders are included.
- Names are random combinations of common first names and surnames.
- Phone numbers come from one clearly fake block (`0300-0000000` to `0300-0000099`), e-mails use `example.com`.
- The eight delivery areas are real places; the addresses in them are invented.
- Patterns such as lunch and dinner peaks are built in on purpose, so the models have something to find.

## Run it on your computer
You need Node 20 or newer and Python 3.12 or newer. PostgreSQL does not have to be installed; commands are for Windows.

```
npm install
npm run pg:install
python -m venv .venv
.venv\Scripts\python -m pip install -r ml/requirements.txt

npm run pg:start        # local PostgreSQL on port 5433; creates server/.env
npm run db:reset        # tables, data, models (about 1 minute)
npm start               # API on http://localhost:3000
npm run dev             # in a second terminal: the app on http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm test` | all tests; outputs go to [docs/pg/](docs/pg/) |
| `npm run db:verify` | checks that the database is complete |
| `npm run db:queries` | runs the demo queries |
| `npm run pg:stop` | stops the local PostgreSQL |

To put it online for free: [Deploy to Neon and Vercel](docs/DEPLOY_NEON_VERCEL.md).

## Tests

| Test | Result |
|---|---|
| `place_order` | 22/22 |
| Triggers and order states | 53/53 |
| Roles | 17/17 |
| Two sessions at the same time | 2/2 |
| API | 118/118 |
| One order from start to end | 32/32 |

The same cases give the same results in MySQL: [parity report](docs/parity_report.md).

## Folders

| Folder | Contents |
|---|---|
| `db/postgres/` | the database and its tests |
| `db/mysql/` | the original MySQL files, for comparison |
| `server/`, `api/` | Express API and its entry point for Vercel |
| `client/` | React app |
| `data/`, `ml/` | data generator, models |
| `scripts/`, `dev/` | setup, checks, local PostgreSQL |
| `docs/` | documentation; files without `_pg` in their name were written for the MySQL version |

## Credits
Food photos: Wikimedia Commons, CC0 and CC BY. [Every photo with its author](docs/CREDITS.md).
