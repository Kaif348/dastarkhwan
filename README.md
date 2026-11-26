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

_More sections will be added as each slice is completed._
