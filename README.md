# Food Delivery Database Project

A MySQL 8 food-delivery system: schema, realistic generated data, stored
procedures, triggers, indexing/performance analysis, a Node server and an ML
component.

## Layout
| Folder    | Contents |
|-----------|----------|
| `db/`     | `schema.sql`, `indexes.sql`, `procedures.sql`, `triggers.sql`, `tests/` |
| `data/`   | `generate_data.py` (seeded synthetic data) + `requirements.txt` |
| `server/` | Node API (`.env.example` → copy to `.env`) |
| `client/` | Front end |
| `ml/`     | ML scripts; trained models in `ml/models/` (git-ignored) |
| `docs/`   | `viva_notes.md`, `performance.md` |

## Setup
1. Copy `server/.env.example` to `server/.env` and set the DB password.
2. Put the same password in `db/local.cnf` (git-ignored).
3. `mysql --defaults-extra-file=db/local.cnf < db/schema.sql`
4. `python -m pip install -r data/requirements.txt && python data/generate_data.py`
5. `mysql --defaults-extra-file=db/local.cnf < db/procedures.sql`
6. `mysql --defaults-extra-file=db/local.cnf < db/triggers.sql`

7. Server: `cd server && npm install && npm run seed && npm start` → http://localhost:3000/api/health

Run every command from the project root (`concurrency_setup.sql` uses a relative `SOURCE`), except the `server/` npm commands.

## Demo logins (password `Demo@123`)
| Email | Role | Linked to |
|-------|------|-----------|
| `customer@demo.test` | customer | the customer with the most delivered orders |
| `owner@demo.test` | owner | the most popular 24-hour restaurant |
| `rider@demo.test` | rider | a rider placed at that restaurant (gets its jobs first) |
| `admin@demo.test` | admin | — |

Created by `npm run seed` in `server/` (safe to re-run; re-run after regenerating data).

## Tests
| Command | Checks |
|---------|--------|
| `mysql --defaults-extra-file=db/local.cnf -t food_delivery < data/realism_checks.sql` | realism rules R1–R8 + money integrity |
| `mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/test_place_order.sql` | place_order validations (16 checks) |
| `mysql --defaults-extra-file=db/local.cnf -t food_delivery < db/tests/test_triggers.sql` | lifecycle, history, rider, payment, rating triggers (46 checks) |
| `cd server && npm run test:smoke` | every API endpoint, incl. 401/403/404/409 and SIGNAL→400 (68 checks) |
| `python db/tests/concurrency_demo.py` | automated two-session `assign_rider` locking test (2 scenarios, PASS/FAIL, ~35 s) |
| [db/tests/concurrency_assign_rider.md](db/tests/concurrency_assign_rider.md) | the same test done by hand in two terminals |

_More sections will be added as each slice is completed._
