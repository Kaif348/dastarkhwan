# Progress

_Updated after every slice. Brief: [PROJECT_BRIEF.md](PROJECT_BRIEF.md). Choices: [DECISIONS.md](DECISIONS.md)._

## Done
- S0–S3: schema, seeded data, procedures, triggers, SQL tests (place_order 16/16, triggers 46/46).
- A: concurrency demo `python db/tests/concurrency_demo.py`, both scenarios PASS ([output](concurrency_demo_output.txt)).
- B (S4): Express API, 24 endpoints, demo users seeded, smoke test 68/68 ([output](api_smoke_output.txt)).
  Schema extended (users, predicted_minutes, avg_prep_minutes, item_association, `ready` status; see D4–D8).

- C (S5): React customer pages (login/register, restaurants + filters, menu + cart + recommendations + ETA, checkout, my orders, tracking with 5 s polling). `npm run build` OK.

## In progress
- D (S6): owner/rider pages + E2E checkpoint

## Remaining
- E (S7) views/roles/queries/admin
- F (S8) FBT rules · G (S9) ETA model + FastAPI · H (S10) docs

## Known issues
- `/api/recommendations` returns `[]` until S8 fills `item_association` (expected).
- `/api/delivery-estimate` uses the formula fallback until S9 provides the ML service (expected).

## How to run (so far)
```
mysql --defaults-extra-file=db/local.cnf < db/schema.sql
python data/generate_data.py
mysql --defaults-extra-file=db/local.cnf < db/procedures.sql
mysql --defaults-extra-file=db/local.cnf < db/triggers.sql
cd server && npm install && npm run seed && npm start      # API on :3000
npm run test:smoke                                         # (in server/)
python db/tests/concurrency_demo.py
```
