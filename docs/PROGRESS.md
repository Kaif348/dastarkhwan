# Progress

_Updated after every slice. Brief: [PROJECT_BRIEF.md](PROJECT_BRIEF.md). Choices: [DECISIONS.md](DECISIONS.md)._

## Done
- S0–S3: schema, seeded data, procedures, triggers, SQL tests (place_order 16/16, triggers 46/46).
- A: concurrency demo `python db/tests/concurrency_demo.py`, both scenarios PASS ([output](concurrency_demo_output.txt)).
- B (S4): Express API, 24 endpoints, demo users seeded, smoke test 68/68 ([output](api_smoke_output.txt)).
  Schema extended (users, predicted_minutes, avg_prep_minutes, item_association, `ready` status; see D4–D8).

- C (S5): React customer pages (login/register, restaurants + filters, menu + cart + recommendations + ETA, checkout, my orders, tracking with 5 s polling). `npm run build` OK.

- D (S6): owner dashboard (Accept/Preparing/Ready), owner menu CRUD, rider jobs (Picked up/Delivered).
  **E2E checkpoint PASS 26/26** ([output](e2e_output.txt)); `npm run build` OK; headless-Chrome render check 12/12.

- E (S7): 8 views, 4 roles + test users (role test 16/16, [output](roles_test_output.txt)), 12 demo queries ([output](queries_output.txt)),
  admin API (smoke now **81/81**), admin dashboard with Recharts + promo management. Render check 13/13 ([output](ui_render_check.txt)).

- F (S8): `ml/fbt.py` apriori per restaurant: 6,025 rules in item_association ([output](fbt_output.txt)); recommendations endpoint now returns suggestions.

- G (S9): ETA model: GradientBoosting **MAE 4.40 min** (R² 0.68) vs formula 8.01, LinearRegression 5.00 ([ml_results.md](ml_results.md)).
  FastAPI `/predict` on :8001; Express uses it (smoke shows `via ml`) and falls back when it is down (tested).

## In progress
- H (S10): docs (performance, normalization, ER diagram, viva notes, README)

## Remaining
- (none after S10)

## Known issues
- Role ASSIGNMENT (`db/roles_assign.sql`) needs ROLE_ADMIN: ERROR 1227 as fooddb_app. Run `db/admin_once.sql` once as a MySQL admin. Until then `test_roles.py` applies the same grants directly (D16); all 16 role checks pass either way.

## How to run (so far)
```
mysql --defaults-extra-file=db/local.cnf < db/schema.sql
python data/generate_data.py
mysql --defaults-extra-file=db/local.cnf < db/procedures.sql
mysql --defaults-extra-file=db/local.cnf < db/triggers.sql
mysql --defaults-extra-file=db/local.cnf < db/views.sql
python db/tests/test_roles.py                              # creates roles + test users, runs allowed/denied checks
cd server && npm install && npm run seed && npm start      # API on :3000
npm run test:smoke                                         # (in server/)
npm run test:e2e                                           # (in server/) E2E checkpoint
cd client && npm install && npm run dev                    # UI on http://localhost:5173
python -m pip install -r ml/requirements.txt
python ml/fbt.py                                           # fills item_association
python ml/train_eta.py                                      # trains + saves ml/models/eta_model.joblib
python -m uvicorn main:app --app-dir ml/eta_service --port 8001   # ETA service
python db/tests/concurrency_demo.py
```
