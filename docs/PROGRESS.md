# Progress

_Updated after every slice. Brief: [PROJECT_BRIEF.md](PROJECT_BRIEF.md). Choices: [DECISIONS.md](DECISIONS.md)._

## Done
- S0–S3: schema, seeded data, procedures, triggers, SQL tests (16/16, 43/43).
- A: concurrency demo `python db/tests/concurrency_demo.py`, both scenarios PASS. Output saved in [concurrency_demo_output.txt](concurrency_demo_output.txt).

## In progress
- B (S4): Express API

## Remaining
- C (S5) React customer flow · D (S6) owner/rider pages + E2E checkpoint · E (S7) views/roles/queries/admin
- F (S8) FBT rules · G (S9) ETA model + FastAPI · H (S10) docs

## Known issues
- none

## How to run (so far)
```
mysql --defaults-extra-file=db/local.cnf < db/schema.sql
python data/generate_data.py
mysql --defaults-extra-file=db/local.cnf < db/procedures.sql
mysql --defaults-extra-file=db/local.cnf < db/triggers.sql
python db/tests/concurrency_demo.py
```
